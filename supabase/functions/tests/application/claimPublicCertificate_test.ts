import { assertEquals, assertRejects } from "../dev_deps.ts";
import { claimPublicCertificate } from "../../_shared/application/claimPublicCertificate.ts";
import { Email } from "../../_shared/domain/email.ts";
import { DomainError } from "../../_shared/domain/errors.ts";
import { MemoryRequestLimits } from "../../_shared/adapters/memory/requestLimits.ts";
import type { RequestLimits } from "../../_shared/ports/requestLimits.ts";
import {
  CERTIFICATE_NOW,
  certificateWorld,
  EVENT_CODE,
  PERSON_EMAIL,
  PERSON_NAME,
} from "../fixtures/certificate.ts";
import { IP_REGISTRATION_LIMIT } from "../../_shared/domain/requestLimits.ts";

const claim = () => ({
  eventCode: EVENT_CODE,
  name: PERSON_NAME,
  email: Email.parse(PERSON_EMAIL),
  challengeToken: "private-challenge-token",
  remoteIp: "203.0.113.7",
});

const setup = async (
  challengePasses = true,
  blocked: "ip" | "email" | null = null,
) => {
  const calls: unknown[] = [];
  const world = await certificateWorld();
  const requestLimits: RequestLimits = {
    consume: (key, policy) => {
      calls.push(["limit", key, policy]);
      return Promise.resolve(
        key.kind === blocked
          ? { allowed: false, retryAfterSeconds: 17 }
          : { allowed: true },
      );
    },
  };
  return {
    world,
    calls,
    ports: {
      ...world.dependencies,
      humanChallenge: {
        verify: (token: string, remoteIp: string) => {
          calls.push(["challenge", token, remoteIp]);
          return Promise.resolve(challengePasses);
        },
      },
      requestLimits,
    },
  };
};

Deno.test("a claim passes the challenge, then the IP and email limits under the claim scope, then issues", async () => {
  const { world, calls, ports } = await setup();
  const outcome = await claimPublicCertificate(claim(), ports, CERTIFICATE_NOW);
  assertEquals(outcome.status, "issued");
  assertEquals(calls, [
    ["challenge", "private-challenge-token", "203.0.113.7"],
    [
      "limit",
      { kind: "ip", value: "203.0.113.7", scope: "certificate-claim" },
      {
        limit: 20,
        windowSeconds: 3600,
      },
    ],
    [
      "limit",
      { kind: "email", value: PERSON_EMAIL, scope: "certificate-claim" },
      { limit: 5, windowSeconds: 3600 },
    ],
  ]);
  assertEquals(world.mailer.sent.length, 1);
});

Deno.test("a failed challenge consumes no limit and issues nothing", async () => {
  const { world, calls, ports } = await setup(false);
  const error = await assertRejects(
    () => claimPublicCertificate(claim(), ports, CERTIFICATE_NOW),
    DomainError,
  );
  assertEquals(error.code, "CHALLENGE_FAILED");
  assertEquals(calls.length, 1);
  assertEquals(world.certificates.all(), []);
  assertEquals(world.mailer.sent, []);
});

Deno.test("an exhausted limit answers RATE_LIMITED with its retry delay and issues nothing", async () => {
  for (const blocked of ["ip", "email"] as const) {
    const { world, ports } = await setup(true, blocked);
    const error = await assertRejects(
      () => claimPublicCertificate(claim(), ports, CERTIFICATE_NOW),
      DomainError,
    );
    assertEquals([error.code, error.retryAfterSeconds], ["RATE_LIMITED", 17]);
    assertEquals(world.certificates.all(), []);
    assertEquals(world.mailer.sent, []);
  }
});

Deno.test("claim attempts never spend the registration budget of the same email and IP", async () => {
  const world = await certificateWorld();
  const requestLimits = new MemoryRequestLimits(() => CERTIFICATE_NOW);
  const ports = {
    ...world.dependencies,
    humanChallenge: { verify: () => Promise.resolve(true) },
    requestLimits,
  };
  for (let attempt = 0; attempt < 5; attempt++) {
    await claimPublicCertificate(claim(), ports, CERTIFICATE_NOW);
  }
  const sixth = await assertRejects(
    () => claimPublicCertificate(claim(), ports, CERTIFICATE_NOW),
    DomainError,
  );
  assertEquals(sixth.code, "RATE_LIMITED");
  // The registration counters for the same values are untouched.
  assertEquals(
    await requestLimits.consume(
      { kind: "email", value: PERSON_EMAIL },
      { limit: 1, windowSeconds: 3600 },
    ),
    { allowed: true },
  );
  assertEquals(
    await requestLimits.consume(
      { kind: "ip", value: "203.0.113.7" },
      IP_REGISTRATION_LIMIT,
    ),
    { allowed: true },
  );
});
