import { assertEquals } from "../dev_deps.ts";
import { createHandler } from "../../certificates/index.ts";
import { createLogger, type LogEntry } from "../../_shared/log.ts";
import { DomainError } from "../../_shared/domain/errors.ts";
import type { Certificate } from "../../_shared/domain/certificate.ts";
import { MemoryHumanChallenge } from "../../_shared/adapters/memory/humanChallenge.ts";
import { MemoryRequestLimits } from "../../_shared/adapters/memory/requestLimits.ts";
import type { HumanChallenge } from "../../_shared/ports/humanChallenge.ts";
import type { RequestLimits } from "../../_shared/ports/requestLimits.ts";
import {
  API,
  CERTIFICATE_NOW,
  certificateEvent,
  certificateWorld,
  EVENT_CODE,
  PERSON_EMAIL,
  PERSON_NAME,
  SITE,
} from "../fixtures/certificate.ts";

const ORIGIN = SITE;
const ROUTE = "https://edge.example.invalid/functions/v1/certificates/claims";
const CODE = "ECCIA-UT1-0A1B2C3D";
const validBody = {
  event_code: EVENT_CODE,
  correo: ` ${PERSON_EMAIL.toUpperCase()} `,
  challenge_token: "private-challenge-token",
};

const post = (
  body: unknown = validBody,
  options: { origin?: string | null; url?: string; forwardedFor?: string } = {},
) => {
  const headers = new Headers({ "content-type": "application/json" });
  const origin = options.origin === undefined ? ORIGIN : options.origin;
  if (origin !== null) headers.set("origin", origin);
  if (options.forwardedFor !== undefined) {
    headers.set("x-forwarded-for", options.forwardedFor);
  }
  return new Request(options.url ?? ROUTE, {
    method: "POST",
    headers,
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
};

const setup = async (options: {
  humanChallenge?: HumanChallenge;
  requestLimits?: RequestLimits;
  world?: Parameters<typeof certificateWorld>[0];
} = {}) => {
  const world = await certificateWorld(options.world);
  const entries: LogEntry[] = [];
  const handler = createHandler({
    ...world.dependencies,
    humanChallenge: options.humanChallenge ?? new MemoryHumanChallenge(true),
    requestLimits: options.requestLimits ??
      new MemoryRequestLimits(() => CERTIFICATE_NOW),
    now: () => CERTIFICATE_NOW,
    publicSiteUrl: ORIGIN,
    logger: createLogger((entry) => entries.push(entry)),
    requestId: () => "request-fixture-001",
  });
  return { world, handler, entries };
};

Deno.test("a valid claim answers 200 with only its status and CORS for the public site", async () => {
  const { handler, world } = await setup();
  const response = await handler(post());
  assertEquals(response.status, 200);
  const text = await response.text();
  assertEquals(JSON.parse(text), { status: "issued" });
  // download-certificate serves the PDF by code alone: the claimant must never
  // learn the code, so the certificate reaches only the registered inbox.
  assertEquals(text.includes(CODE), false);
  assertEquals(response.headers.get("access-control-allow-origin"), ORIGIN);
  assertEquals(response.headers.get("x-request-id"), "request-fixture-001");
  assertEquals(world.certificates.all()[0].name, PERSON_NAME);
  assertEquals(world.certificates.all()[0].email, PERSON_EMAIL);
  assertEquals(world.mailer.sent[0].to.value, PERSON_EMAIL);
  assertEquals(
    world.mailer.sent[0].html.includes(
      `${API}/functions/v1/download-certificate?code=${CODE}`,
    ),
    true,
  );
});

Deno.test("a name sent by the claimant is ignored: the registered name is printed", async () => {
  const { handler, world } = await setup();
  const response = await handler(
    post({ ...validBody, nombre_completo: "Impostor Name" }),
  );
  assertEquals(await response.json(), { status: "issued" });
  assertEquals(world.certificates.all()[0].name, PERSON_NAME);
  assertEquals(world.renderer.renders[0].name, PERSON_NAME);
});

Deno.test("both runtime paths reach the claim route", async () => {
  for (
    const url of [
      "https://edge.example.invalid/functions/v1/certificates/claims",
      "https://edge.example.invalid/certificates/claims",
    ]
  ) {
    const { handler } = await setup();
    assertEquals((await handler(post(validBody, { url }))).status, 200);
  }
});

Deno.test("an external certificate is reported as already_issued without its code", async () => {
  const { handler, world } = await setup();
  world.certificates.seed({
    id: "external-1",
    eventCode: EVENT_CODE,
    email: PERSON_EMAIL,
    name: "External Person",
    registrationId: null,
    code: "ECCIA-UT1-EEEEEEEE",
    validationUrl: null,
    storagePath: null,
    status: "external",
    renderingStartedAt: null,
    attempts: 0,
    error: null,
  });
  const response = await handler(post());
  assertEquals(response.status, 200);
  const text = await response.text();
  assertEquals(JSON.parse(text), { status: "already_issued" });
  assertEquals(text.includes("ECCIA-UT1-EEEEEEEE"), false);
  assertEquals(world.mailer.sent.length, 1);
});

Deno.test("a delayed email is a 200 with issued_email_delayed", async () => {
  const { handler, world } = await setup();
  world.mailer.failNext(new DomainError("MAIL_DELIVERY_FAILED"));
  const response = await handler(post());
  assertEquals(response.status, 200);
  assertEquals((await response.json()).status, "issued_email_delayed");
});

Deno.test("preflight answers 204 with CORS only for the public site origin", async () => {
  const { handler } = await setup();
  const preflight = (origin: string) =>
    handler(
      new Request(ROUTE, { method: "OPTIONS", headers: { origin } }),
    );
  const allowed = await preflight(ORIGIN);
  assertEquals(allowed.status, 204);
  assertEquals(allowed.headers.get("access-control-allow-origin"), ORIGIN);
  assertEquals(
    allowed.headers.get("access-control-allow-methods"),
    "POST, OPTIONS",
  );
  const other = await preflight("https://evil.example.invalid");
  assertEquals(other.status, 204);
  assertEquals(other.headers.get("access-control-allow-origin"), null);
  const rejected = await handler(
    post(validBody, { origin: "https://evil.example.invalid" }),
  );
  assertEquals(rejected.headers.get("access-control-allow-origin"), null);
});

Deno.test("unknown routes are 404 and other methods are 405 with an allow header", async () => {
  const { handler } = await setup();
  const missing = await handler(
    post(validBody, { url: "https://edge.example.invalid/certificates/other" }),
  );
  assertEquals([missing.status, (await missing.json()).error], [
    404,
    "NOT_FOUND",
  ]);
  const wrongMethod = await handler(new Request(ROUTE, { method: "GET" }));
  assertEquals(wrongMethod.status, 405);
  assertEquals(wrongMethod.headers.get("allow"), "POST, OPTIONS");
  assertEquals((await wrongMethod.json()).error, "METHOD_NOT_ALLOWED");
});

Deno.test("invalid input is INVALID_INPUT before the challenge or any limit is touched", async () => {
  let touched = 0;
  const humanChallenge: HumanChallenge = {
    verify: () => {
      touched += 1;
      return Promise.resolve(true);
    },
  };
  const { handler, world } = await setup({ humanChallenge });
  for (
    const body of [
      "not json",
      "[]",
      {},
      { ...validBody, event_code: "x" },
      { ...validBody, event_code: 42 },
      { ...validBody, correo: "not-an-email" },
      { ...validBody, correo: 5 },
      { ...validBody, challenge_token: "" },
      { ...validBody, challenge_token: "t".repeat(2049) },
      { ...validBody, challenge_token: undefined },
    ]
  ) {
    const response = await handler(post(body));
    assertEquals(response.status, 400, JSON.stringify(body));
    assertEquals(await response.json(), { error: "INVALID_INPUT" });
  }
  const form = new Request(ROUTE, {
    method: "POST",
    headers: { "content-type": "text/plain" },
    body: JSON.stringify(validBody),
  });
  assertEquals((await handler(form)).status, 400);
  assertEquals(touched, 0);
  assertEquals(world.certificates.all(), []);
});

Deno.test("an oversized body is PAYLOAD_TOO_LARGE", async () => {
  const { handler } = await setup();
  const response = await handler(
    post({ ...validBody, padding: "a b".repeat(10_000) }),
  );
  assertEquals([response.status, (await response.json()).error], [
    413,
    "PAYLOAD_TOO_LARGE",
  ]);
});

Deno.test("domain failures map to the single error table, never echoing input", async () => {
  const cases: [
    string,
    Awaited<ReturnType<typeof setup>> extends infer T ? Promise<T> : never,
    number,
  ][] = [
    ["NOT_REGISTERED", setup({ world: { registered: false } }), 403],
    ["EVENT_NOT_FOUND", setup({ world: { event: null } }), 404],
    [
      "CERTIFICATE_NOT_OFFERED",
      setup({
        world: { event: certificateEvent({ certificatePrefix: null }) },
      }),
      409,
    ],
    [
      "REGISTRATION_NAME_INCOMPLETE",
      setup({ world: { registeredName: "Ana" } }),
      409,
    ],
    [
      "CHALLENGE_FAILED",
      setup({ humanChallenge: new MemoryHumanChallenge(false) }),
      403,
    ],
  ];
  for (const [code, pending, status] of cases) {
    const { handler } = await pending;
    const response = await handler(post());
    assertEquals([response.status, await response.json()], [status, {
      error: code,
    }]);
  }
});

Deno.test("generation failure is a 502 with the fixed error code", async () => {
  const { handler, world } = await setup();
  world.renderer.fail = true;
  const response = await handler(post());
  assertEquals(response.status, 502);
  assertEquals(await response.json(), {
    error: "CERTIFICATE_GENERATION_FAILED",
  });
});

Deno.test("RATE_LIMITED is a 429 carrying retry-after and readable by the public site", async () => {
  const requestLimits: RequestLimits = {
    consume: () => Promise.resolve({ allowed: false, retryAfterSeconds: 17 }),
  };
  const { handler } = await setup({ requestLimits });
  const response = await handler(post());
  assertEquals(response.status, 429);
  assertEquals(response.headers.get("retry-after"), "17");
  assertEquals(
    response.headers.get("access-control-expose-headers"),
    "retry-after",
  );
  assertEquals(await response.json(), { error: "RATE_LIMITED" });
});

Deno.test("the client IP from x-forwarded-for reaches the challenge and the IP limit", async () => {
  const seen: unknown[] = [];
  const humanChallenge: HumanChallenge = {
    verify: (_token, ip) => {
      seen.push(ip);
      return Promise.resolve(true);
    },
  };
  const requestLimits: RequestLimits = {
    consume: (key) => {
      seen.push(key);
      return Promise.resolve({ allowed: true });
    },
  };
  const { handler } = await setup({ humanChallenge, requestLimits });
  await handler(post(validBody, { forwardedFor: "203.0.113.7, 198.51.100.2" }));
  assertEquals(seen[0], "203.0.113.7");
  assertEquals(seen[1], {
    kind: "ip",
    value: "203.0.113.7",
    scope: "certificate-claim",
  });
});

Deno.test("an unexpected failure is a generic 500 and logs no personal data", async () => {
  const { handler, entries } = await setup({
    requestLimits: {
      consume: () => Promise.reject(new Error(`boom ${PERSON_EMAIL}`)),
    },
  });
  const response = await handler(post());
  assertEquals([response.status, await response.json()], [500, {
    error: "INTERNAL_ERROR",
  }]);
  assertEquals(entries, [{
    requestId: "request-fixture-001",
    event: "request.failed",
    status: 500,
    method: "POST",
  }]);
  const serialized = JSON.stringify(entries);
  for (const secret of [PERSON_EMAIL, "Ana", "private-challenge-token"]) {
    assertEquals(serialized.includes(secret), false, secret);
  }
});

Deno.test("a successful claim logs only status and method", async () => {
  const { handler, entries } = await setup();
  await handler(post());
  assertEquals(entries, [{
    requestId: "request-fixture-001",
    event: "request.completed",
    status: 200,
    method: "POST",
  }]);
});

const claimRow = (
  status: Certificate["status"],
  overrides: Partial<Certificate> = {},
): Certificate => ({
  id: `row-${status}`,
  eventCode: EVENT_CODE,
  email: PERSON_EMAIL,
  name: "Stored Name",
  registrationId: null,
  code: "ECCIA-UT1-BBBBBBBB",
  validationUrl: null,
  storagePath: status === "uploaded" || status === "emailed"
    ? "Root/x.pdf"
    : null,
  status,
  renderingStartedAt: status === "rendering" ? CERTIFICATE_NOW : null,
  attempts: 1,
  error: null,
  ...overrides,
});

Deno.test("in every row state the body is only the status and a claimant's name reaches nothing", async (t) => {
  const stale = new Date(CERTIFICATE_NOW.getTime() - 121_000);
  const rows: [string, Certificate | null][] = [
    ["no row", null],
    ["uploaded", claimRow("uploaded")],
    ["emailed", claimRow("emailed")],
    ["external", claimRow("external")],
    ["recent rendering", claimRow("rendering")],
    ["stale rendering", claimRow("rendering", { renderingStartedAt: stale })],
    ["failed", claimRow("failed")],
    ["uploaded without a code", claimRow("uploaded", { code: null })],
  ];
  for (const [label, row] of rows) {
    await t.step(label, async () => {
      const { handler, world } = await setup();
      if (row !== null) world.certificates.seed(row);
      const response = await handler(
        post({ ...validBody, nombre_completo: "Evil Name", name: "Evil Name" }),
      );
      assertEquals(response.status, 200);
      const text = await response.text();
      assertEquals(Object.keys(JSON.parse(text)), ["status"]);
      assertEquals(/ECCIA-UT1|download|validar|http/i.test(text), false);
      for (const render of world.renderer.renders) {
        assertEquals(render.name, PERSON_NAME);
      }
      for (const stored of world.certificates.all()) {
        assertEquals(stored.name.includes("Evil"), false);
      }
      for (const mail of world.mailer.sent) {
        assertEquals(mail.html.includes("Evil"), false);
      }
    });
  }
});

Deno.test("a registered name that cannot be printed blocks only what would be rendered", async (t) => {
  const cases: [string, Certificate | null, number, unknown][] = [
    ["no row", null, 409, { error: "REGISTRATION_NAME_INCOMPLETE" }],
    ["emailed", claimRow("emailed"), 200, { status: "already_issued" }],
    ["failed", claimRow("failed"), 409, {
      error: "REGISTRATION_NAME_INCOMPLETE",
    }],
    ["recent rendering", claimRow("rendering"), 200, { status: "pending" }],
  ];
  for (const [label, row, status, body] of cases) {
    await t.step(label, async () => {
      const { handler, world } = await setup({
        world: { registeredName: "Ana" },
      });
      if (row !== null) world.certificates.seed(row);
      const before = world.certificates.all();
      const response = await handler(post());
      assertEquals([response.status, await response.json()], [status, body]);
      assertEquals(world.renderer.renders, []);
      if (status === 409) assertEquals(world.certificates.all(), before);
    });
  }
});
