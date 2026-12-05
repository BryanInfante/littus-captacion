import { assertEquals, assertRejects } from "../dev_deps.ts";
import { issueCertificate } from "../../_shared/application/issueCertificate.ts";
import { Email } from "../../_shared/domain/email.ts";
import { DomainError } from "../../_shared/domain/errors.ts";
import type { Certificate } from "../../_shared/domain/certificate.ts";
import {
  API,
  CERTIFICATE_NOW,
  certificateEvent,
  certificateWorld,
  EVENT_CODE,
  PERSON_EMAIL,
  PERSON_NAME,
  SITE,
  STORAGE_ROOT,
  TEMPLATE_BYTES,
  withOverrides,
} from "../fixtures/certificate.ts";

// The claim carries no name: whoever claims never decides what is printed.
const input = () => ({
  eventCode: EVENT_CODE,
  email: Email.parse(PERSON_EMAIL),
});

const CODE = "ECCIA-UT1-0A1B2C3D";
const SEEDED_CODE = "ECCIA-UT1-AAAAAAAA";
const PDF_PATH = `certificados/${EVENT_CODE}/2026/${CODE}.pdf`;
const validation = (code: string) =>
  `${SITE}/validar-certificado.html?code=${code}`;
const download = (code: string) =>
  `${API}/functions/v1/download-certificate?code=${code}`;
// Every claim is its own delivery, so a resend is never swallowed as a replay.
const attemptKey = (code: string, at = CERTIFICATE_NOW) =>
  `certificate/${code}/${at.getTime()}`;

const seeded = (overrides: Partial<Certificate>): Certificate => ({
  id: "seeded-certificate",
  eventCode: EVENT_CODE,
  email: PERSON_EMAIL,
  name: "Seeded Name",
  registrationId: "seeded-registration",
  code: SEEDED_CODE,
  validationUrl: validation(SEEDED_CODE),
  storagePath: null,
  status: "rendering",
  renderingStartedAt: CERTIFICATE_NOW,
  attempts: 1,
  error: null,
  ...overrides,
});

const worldWith = async (
  rows: readonly Certificate[],
  options: { registeredName?: string } = {},
) => {
  const world = await certificateWorld(options);
  const { MemoryCertificates } = await import(
    "../../_shared/adapters/memory/certificates.ts"
  );
  const certificates = new MemoryCertificates(rows);
  return {
    ...world,
    certificates,
    dependencies: { ...world.dependencies, certificates },
  };
};

const code = (error: unknown) => error instanceof DomainError ? error.code : "";

Deno.test("a new claim renders the registered name, stores the PDF, emails it and reports only issued", async () => {
  const world = await certificateWorld();
  const outcome = await issueCertificate(
    input(),
    world.dependencies,
    CERTIFICATE_NOW,
  );

  assertEquals(outcome, { status: "issued" });
  assertEquals(world.renderer.renders, [{
    templateBytes: TEMPLATE_BYTES,
    name: PERSON_NAME,
    code: CODE,
    validationUrl: validation(CODE),
  }]);
  assertEquals([...world.files.files.keys()].sort(), [
    PDF_PATH,
    `plantillas/${EVENT_CODE}.pdf`,
  ]);
  assertEquals(world.files.files.get(PDF_PATH)?.contentType, "application/pdf");
  assertEquals(
    new TextDecoder().decode(world.files.files.get(PDF_PATH)?.bytes),
    `%PDF-memory ${CODE} ${PERSON_NAME}`,
  );
  const [row] = world.certificates.all();
  assertEquals(world.certificates.all().length, 1);
  assertEquals(row.status, "emailed");
  assertEquals(row.code, CODE);
  assertEquals(row.name, PERSON_NAME);
  assertEquals(row.email, PERSON_EMAIL);
  assertEquals(row.registrationId, world.registration?.id);
  assertEquals(row.storagePath, `${STORAGE_ROOT}/${PDF_PATH}`);
  assertEquals(row.error, null);
  assertEquals(world.mailer.sent.length, 1);
  const [mail] = world.mailer.sent;
  assertEquals(mail.to.value, PERSON_EMAIL);
  assertEquals(mail.idempotencyKey, attemptKey(CODE));
  assertEquals(mail.tags, [
    { name: "email_type", value: "certificate_delivery" },
    { name: "event", value: EVENT_CODE },
  ]);
  assertEquals(mail.html.includes(CODE), true);
  assertEquals(mail.html.includes(download(CODE)), true);
});

Deno.test("the printed name is the registered one with its whitespace normalized", async () => {
  const world = await certificateWorld({
    registeredName: "  Ana   María\tPérez ",
  });
  await issueCertificate(input(), world.dependencies, CERTIFICATE_NOW);
  assertEquals(world.renderer.renders[0].name, PERSON_NAME);
  assertEquals(world.certificates.all()[0].name, PERSON_NAME);
});

Deno.test("a registered name that cannot be printed stops the claim before any write", async () => {
  for (const registeredName of ["Ana", "Ana  ", "A B"]) {
    const world = await certificateWorld({ registeredName });
    const error = await assertRejects(
      () => issueCertificate(input(), world.dependencies, CERTIFICATE_NOW),
      DomainError,
      undefined,
      registeredName,
    );
    assertEquals(code(error), "REGISTRATION_NAME_INCOMPLETE", registeredName);
    assertEquals(world.certificates.all(), [], registeredName);
    assertEquals(world.renderer.renders, [], registeredName);
    assertEquals(world.mailer.sent, [], registeredName);
  }

  const retry = await worldWith([seeded({ status: "failed" })], {
    registeredName: "Ana",
  });
  const before = retry.certificates.all();
  const error = await assertRejects(
    () => issueCertificate(input(), retry.dependencies, CERTIFICATE_NOW),
    DomainError,
  );
  assertEquals(code(error), "REGISTRATION_NAME_INCOMPLETE");
  assertEquals(retry.certificates.all(), before);
  assertEquals(retry.renderer.renders, []);
});

Deno.test("an unknown or inactive event, and a missing prefix, stop the claim before any write", async () => {
  for (
    const [event, expected] of [
      [null, "EVENT_NOT_FOUND"],
      [certificateEvent({ active: false }), "EVENT_NOT_FOUND"],
      [
        certificateEvent({ certificatePrefix: null }),
        "CERTIFICATE_NOT_OFFERED",
      ],
      [
        certificateEvent({ certificatePrefix: undefined }),
        "CERTIFICATE_NOT_OFFERED",
      ],
    ] as const
  ) {
    const world = await certificateWorld({ event });
    const error = await assertRejects(
      () => issueCertificate(input(), world.dependencies, CERTIFICATE_NOW),
      DomainError,
    );
    assertEquals(code(error), expected);
    assertEquals(world.certificates.all(), []);
    assertEquals(world.renderer.renders, []);
    assertEquals(world.mailer.sent, []);
  }
});

Deno.test("a person registered only to another event is not registered for this one", async () => {
  const world = await certificateWorld({ registered: false });
  const error = await assertRejects(
    () => issueCertificate(input(), world.dependencies, CERTIFICATE_NOW),
    DomainError,
  );
  assertEquals(code(error), "NOT_REGISTERED");
  assertEquals(world.certificates.all(), []);
  assertEquals(world.mailer.sent, []);
});

Deno.test("uploaded and emailed rows are emailed again with their stored name, without rendering, and answer already_issued", async () => {
  for (const status of ["uploaded", "emailed"] as const) {
    const world = await worldWith([
      seeded({ status, storagePath: "Root/x.pdf" }),
    ]);
    const outcome = await issueCertificate(
      input(),
      world.dependencies,
      CERTIFICATE_NOW,
    );
    assertEquals(outcome, { status: "already_issued" }, status);
    assertEquals(world.renderer.renders, [], status);
    assertEquals(world.files.files.size, 1, status);
    assertEquals(world.mailer.sent.length, 1, status);
    const [mail] = world.mailer.sent;
    assertEquals(mail.to.value, PERSON_EMAIL, status);
    assertEquals(mail.idempotencyKey, attemptKey(SEEDED_CODE), status);
    assertEquals(mail.html.includes("Seeded Name"), true, status);
    assertEquals(mail.html.includes(download(SEEDED_CODE)), true, status);
    const [row] = world.certificates.all();
    assertEquals([row.status, row.attempts], ["emailed", 1], status);
  }
});

Deno.test("an issued certificate is emailed again even when the registered name could not be printed today", async () => {
  const world = await worldWith(
    [seeded({ status: "emailed", storagePath: "Root/x.pdf" })],
    { registeredName: "Ana" },
  );
  const outcome = await issueCertificate(
    input(),
    world.dependencies,
    CERTIFICATE_NOW,
  );
  assertEquals(outcome, { status: "already_issued" });
  assertEquals(world.mailer.sent.length, 1);
});

Deno.test("a failed resend reports issued_email_delayed and records why on the row, except on an external one", async () => {
  const undelivered = await worldWith([
    seeded({ status: "uploaded", storagePath: "Root/x.pdf" }),
  ]);
  undelivered.mailer.failNext(new DomainError("MAIL_DELIVERY_FAILED"));
  assertEquals(
    await issueCertificate(input(), undelivered.dependencies, CERTIFICATE_NOW),
    { status: "issued_email_delayed" },
  );
  const [pending] = undelivered.certificates.all();
  assertEquals([pending.status, pending.error], [
    "uploaded",
    "MAIL_DELIVERY_FAILED",
  ]);

  // A delivered row keeps its status but carries the reason, so a resend that
  // keeps failing leaves a trace operators can query.
  const delivered = await worldWith([
    seeded({ status: "emailed", storagePath: "Root/x.pdf" }),
  ]);
  delivered.mailer.failNext(new DomainError("MAIL_DELIVERY_FAILED"));
  assertEquals(
    await issueCertificate(input(), delivered.dependencies, CERTIFICATE_NOW),
    { status: "issued_email_delayed" },
  );
  const [kept] = delivered.certificates.all();
  assertEquals([kept.status, kept.error], ["emailed", "MAIL_DELIVERY_FAILED"]);

  const external = await worldWith([seeded({ status: "external" })]);
  const before = external.certificates.all();
  external.mailer.failNext(new DomainError("MAIL_DELIVERY_FAILED"));
  assertEquals(
    await issueCertificate(input(), external.dependencies, CERTIFICATE_NOW),
    { status: "issued_email_delayed" },
  );
  assertEquals(external.certificates.all(), before);
});

Deno.test("a successful resend clears the reason a previous send left", async () => {
  for (const status of ["uploaded", "emailed"] as const) {
    const world = await worldWith([
      seeded({
        status,
        storagePath: "Root/x.pdf",
        error: "MAIL_DELIVERY_FAILED",
      }),
    ]);
    assertEquals(
      await issueCertificate(input(), world.dependencies, CERTIFICATE_NOW),
      { status: "already_issued" },
      status,
    );
    const [row] = world.certificates.all();
    assertEquals([row.status, row.error], ["emailed", null], status);
  }
});

Deno.test("an external certificate is emailed with its validation link only and is never touched", async () => {
  const world = await worldWith([seeded({ status: "external" })]);
  const before = world.certificates.all();
  const outcome = await issueCertificate(
    input(),
    world.dependencies,
    CERTIFICATE_NOW,
  );
  assertEquals(outcome, { status: "already_issued" });
  assertEquals(world.certificates.all(), before);
  assertEquals(world.renderer.renders, []);
  assertEquals(world.mailer.sent.length, 1);
  const [mail] = world.mailer.sent;
  assertEquals(mail.html.includes(validation(SEEDED_CODE)), true);
  assertEquals(mail.html.includes("download-certificate"), false);
});

Deno.test("a recent rendering row answers pending without a second render or an email", async () => {
  const world = await worldWith([
    seeded({
      status: "rendering",
      renderingStartedAt: new Date(CERTIFICATE_NOW.getTime() - 60_000),
    }),
  ]);
  const before = world.certificates.all();
  const outcome = await issueCertificate(
    input(),
    world.dependencies,
    CERTIFICATE_NOW,
  );
  assertEquals(outcome, { status: "pending" });
  assertEquals(world.certificates.all(), before);
  assertEquals(world.renderer.renders, []);
  assertEquals(world.mailer.sent, []);
});

Deno.test("a rendering row older than two minutes is retried under its own code with the registered name", async () => {
  const world = await worldWith([
    seeded({
      status: "rendering",
      renderingStartedAt: new Date(CERTIFICATE_NOW.getTime() - 121_000),
    }),
  ]);
  const outcome = await issueCertificate(
    input(),
    world.dependencies,
    CERTIFICATE_NOW,
  );
  assertEquals(outcome, { status: "issued" });
  const [row] = world.certificates.all();
  assertEquals(row.status, "emailed");
  assertEquals(row.code, SEEDED_CODE);
  assertEquals(row.attempts, 2);
  assertEquals(row.name, PERSON_NAME);
  assertEquals(world.renderer.renders.length, 1);
  assertEquals(world.renderer.renders[0].name, PERSON_NAME);
  assertEquals(world.mailer.sent.length, 1);
  assertEquals(
    world.files.files.has(`certificados/${EVENT_CODE}/2026/${SEEDED_CODE}.pdf`),
    true,
  );
});

Deno.test("a failed row is retried and its error is cleared", async () => {
  const world = await worldWith([
    seeded({ status: "failed", error: "Certificate generation failed" }),
  ]);
  const outcome = await issueCertificate(
    input(),
    world.dependencies,
    CERTIFICATE_NOW,
  );
  assertEquals(outcome, { status: "issued" });
  const [row] = world.certificates.all();
  assertEquals([row.status, row.attempts, row.error], ["emailed", 2, null]);
});

Deno.test("two simultaneous claims render once: the loser sees the winner's row as pending", async () => {
  const world = await certificateWorld();
  const [first, second] = await Promise.all([
    issueCertificate(input(), world.dependencies, CERTIFICATE_NOW),
    issueCertificate(input(), world.dependencies, CERTIFICATE_NOW),
  ]);
  assertEquals([first.status, second.status].sort(), ["issued", "pending"]);
  assertEquals(world.certificates.all().length, 1);
  assertEquals(world.renderer.renders.length, 1);
  assertEquals(world.mailer.sent.length, 1);
});

Deno.test("an insert conflict recovers the existing row and emails it again instead of failing", async () => {
  const world = await worldWith([
    seeded({ status: "uploaded", storagePath: "Root/x.pdf" }),
  ]);
  // The first read misses the row another request is inserting right now.
  const racing = withOverrides(world.certificates, {
    find: () => Promise.resolve(null),
  });
  const outcome = await issueCertificate(
    input(),
    { ...world.dependencies, certificates: racing },
    CERTIFICATE_NOW,
  );
  assertEquals(outcome, { status: "already_issued" });
  assertEquals(world.certificates.all().length, 1);
  assertEquals(world.certificates.all()[0].code, SEEDED_CODE);
  assertEquals(world.renderer.renders, []);
  assertEquals(world.mailer.sent.length, 1);
});

Deno.test("a lost restart race answers pending from the winner's row", async () => {
  const world = await worldWith([seeded({ status: "failed" })]);
  const losing = withOverrides(world.certificates, {
    restart: async (current, restart) => {
      // Another request restarts the same row first.
      await world.certificates.restart(current, restart);
      return world.certificates.restart(current, restart);
    },
  });
  const outcome = await issueCertificate(
    input(),
    { ...world.dependencies, certificates: losing },
    CERTIFICATE_NOW,
  );
  assertEquals(outcome, { status: "pending" });
  assertEquals(world.renderer.renders, []);
  assertEquals(world.mailer.sent, []);
});

Deno.test("each generation failure marks the row failed with a fixed message and answers CERTIFICATE_GENERATION_FAILED", async () => {
  const failures: [
    string,
    (w: Awaited<ReturnType<typeof certificateWorld>>) => void,
  ][] = [
    ["template missing", (w) => w.files.files.clear()],
    ["template unreadable", (w) => {
      w.files.failRead = true;
    }],
    ["renderer failure", (w) => {
      w.renderer.fail = true;
    }],
    ["upload failure", (w) => {
      w.files.failUpload = true;
    }],
  ];
  for (const [label, arrange] of failures) {
    const world = await certificateWorld();
    arrange(world);
    const error = await assertRejects(
      () => issueCertificate(input(), world.dependencies, CERTIFICATE_NOW),
      DomainError,
      undefined,
      label,
    );
    assertEquals(code(error), "CERTIFICATE_GENERATION_FAILED", label);
    const [row] = world.certificates.all();
    assertEquals(row.status, "failed", label);
    assertEquals(row.error, "Certificate generation failed", label);
    assertEquals(row.storagePath, null, label);
    assertEquals(world.mailer.sent, [], label);
    assertEquals(
      [...world.files.files.keys()].filter((path) =>
        path.startsWith("certificados/")
      ),
      [],
      label,
    );
  }
});

Deno.test("a row that cannot record the upload deletes the stored PDF and ends failed", async () => {
  const world = await certificateWorld();
  const broken = withOverrides(world.certificates, {
    markUploaded: () => Promise.reject(new Error("database unavailable")),
  });
  const error = await assertRejects(
    () =>
      issueCertificate(
        input(),
        { ...world.dependencies, certificates: broken },
        CERTIFICATE_NOW,
      ),
    DomainError,
  );
  assertEquals(code(error), "CERTIFICATE_GENERATION_FAILED");
  assertEquals(world.files.files.has(PDF_PATH), false);
  assertEquals(world.certificates.all()[0].status, "failed");
  assertEquals(world.mailer.sent, []);
});

Deno.test("a mail failure after the upload keeps the certificate valid, and the next claim delivers it", async () => {
  const world = await certificateWorld();
  world.mailer.failNext(new DomainError("MAIL_DELIVERY_FAILED"));
  const outcome = await issueCertificate(
    input(),
    world.dependencies,
    CERTIFICATE_NOW,
  );
  assertEquals(outcome, { status: "issued_email_delayed" });
  const [row] = world.certificates.all();
  assertEquals(row.status, "uploaded");
  assertEquals(row.error, "MAIL_DELIVERY_FAILED");
  assertEquals(row.storagePath, `${STORAGE_ROOT}/${PDF_PATH}`);
  assertEquals(world.files.files.has(PDF_PATH), true);

  const later = new Date(CERTIFICATE_NOW.getTime() + 600_000);
  const again = await issueCertificate(input(), world.dependencies, later);
  assertEquals(again, { status: "already_issued" });
  assertEquals(world.renderer.renders.length, 1);
  assertEquals(world.mailer.sent.length, 1);
  assertEquals(world.mailer.sent[0].idempotencyKey, attemptKey(CODE, later));
  assertEquals(world.certificates.all()[0].status, "emailed");
});

Deno.test("the issuance year in the path is the year the claim is made", async () => {
  const world = await certificateWorld();
  await issueCertificate(
    input(),
    world.dependencies,
    new Date("2027-01-02T00:00:00.000Z"),
  );
  assertEquals(
    world.files.files.has(`certificados/${EVENT_CODE}/2027/${CODE}.pdf`),
    true,
  );
});

Deno.test("claims are looked up by email and event, never by email alone", async () => {
  const world = await worldWith([
    seeded({ eventCode: "another-event", status: "emailed" }),
  ]);
  const outcome = await issueCertificate(
    input(),
    world.dependencies,
    CERTIFICATE_NOW,
  );
  assertEquals(outcome, { status: "issued" });
  assertEquals(world.certificates.all().length, 2);
  assertEquals(
    world.certificates.all().some((row) => row.code === CODE),
    true,
  );
});
