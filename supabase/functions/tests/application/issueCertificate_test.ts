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

const input = (name = PERSON_NAME) => ({
  eventCode: EVENT_CODE,
  name,
  email: Email.parse(PERSON_EMAIL),
});

const CODE = "ECCIA-UT1-0A1B2C3D";
const PDF_PATH = `certificados/${EVENT_CODE}/2026/${CODE}.pdf`;

const seeded = (overrides: Partial<Certificate>): Certificate => ({
  id: "seeded-certificate",
  eventCode: EVENT_CODE,
  email: PERSON_EMAIL,
  name: "Seeded Name",
  registrationId: "seeded-registration",
  code: "ECCIA-UT1-AAAAAAAA",
  validationUrl: `${SITE}/validar-certificado.html?code=ECCIA-UT1-AAAAAAAA`,
  storagePath: null,
  status: "rendering",
  renderingStartedAt: CERTIFICATE_NOW,
  attempts: 1,
  error: null,
  ...overrides,
});

const worldWith = async (rows: readonly Certificate[]) => {
  const world = await certificateWorld();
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

Deno.test("a new claim renders from the event template, stores the PDF, emails it and reports issued", async () => {
  const world = await certificateWorld();
  const outcome = await issueCertificate(
    input(),
    world.dependencies,
    CERTIFICATE_NOW,
  );

  assertEquals(outcome, {
    status: "issued",
    code: CODE,
    validationUrl: `${SITE}/validar-certificado.html?code=${CODE}`,
    certificateUrl: `${API}/functions/v1/download-certificate?code=${CODE}`,
  });
  assertEquals(world.renderer.renders, [{
    templateBytes: TEMPLATE_BYTES,
    name: PERSON_NAME,
    code: CODE,
    validationUrl: `${SITE}/validar-certificado.html?code=${CODE}`,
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
  assertEquals(mail.idempotencyKey, `certificate/${CODE}`);
  assertEquals(mail.tags, [
    { name: "email_type", value: "certificate_delivery" },
    { name: "event", value: EVENT_CODE },
  ]);
  assertEquals(mail.html.includes(CODE), true);
  assertEquals(mail.html.includes(outcome.certificateUrl ?? "missing"), true);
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

Deno.test("uploaded and emailed rows answer already_issued without rendering, uploading or emailing", async () => {
  for (const status of ["uploaded", "emailed"] as const) {
    const world = await worldWith([
      seeded({ status, storagePath: "Root/x.pdf" }),
    ]);
    const before = world.certificates.all();
    const outcome = await issueCertificate(
      input(),
      world.dependencies,
      CERTIFICATE_NOW,
    );
    assertEquals(outcome, {
      status: "already_issued",
      code: "ECCIA-UT1-AAAAAAAA",
      validationUrl: `${SITE}/validar-certificado.html?code=ECCIA-UT1-AAAAAAAA`,
      certificateUrl:
        `${API}/functions/v1/download-certificate?code=ECCIA-UT1-AAAAAAAA`,
    });
    assertEquals(world.certificates.all(), before);
    assertEquals(world.renderer.renders, []);
    assertEquals(world.mailer.sent, []);
    assertEquals(world.files.files.size, 1);
  }
});

Deno.test("an external certificate answers already_issued with no download link and is never touched", async () => {
  const world = await worldWith([seeded({ status: "external" })]);
  const before = world.certificates.all();
  const outcome = await issueCertificate(
    input(),
    world.dependencies,
    CERTIFICATE_NOW,
  );
  assertEquals(outcome, {
    status: "already_issued",
    code: "ECCIA-UT1-AAAAAAAA",
    validationUrl: `${SITE}/validar-certificado.html?code=ECCIA-UT1-AAAAAAAA`,
    certificateUrl: null,
  });
  assertEquals(world.certificates.all(), before);
  assertEquals(world.renderer.renders, []);
  assertEquals(world.mailer.sent, []);
});

Deno.test("a recent rendering row answers pending without a second render", async () => {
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
  assertEquals(outcome.status, "pending");
  assertEquals(outcome.code, "ECCIA-UT1-AAAAAAAA");
  assertEquals(
    outcome.certificateUrl,
    `${API}/functions/v1/download-certificate?code=ECCIA-UT1-AAAAAAAA`,
  );
  assertEquals(world.certificates.all(), before);
  assertEquals(world.renderer.renders, []);
  assertEquals(world.mailer.sent, []);
});

Deno.test("a rendering row older than two minutes is retried under its own code", async () => {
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
  assertEquals(outcome.status, "issued");
  assertEquals(outcome.code, "ECCIA-UT1-AAAAAAAA");
  const [row] = world.certificates.all();
  assertEquals(row.status, "emailed");
  assertEquals(row.attempts, 2);
  assertEquals(row.name, PERSON_NAME);
  assertEquals(world.renderer.renders.length, 1);
  assertEquals(world.mailer.sent.length, 1);
  assertEquals(
    world.files.files.has(
      `certificados/${EVENT_CODE}/2026/ECCIA-UT1-AAAAAAAA.pdf`,
    ),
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
  assertEquals(outcome.status, "issued");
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
  assertEquals(first.code, second.code);
  assertEquals(world.certificates.all().length, 1);
  assertEquals(world.renderer.renders.length, 1);
  assertEquals(world.mailer.sent.length, 1);
});

Deno.test("an insert conflict recovers the existing row instead of failing", async () => {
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
  assertEquals(outcome.status, "already_issued");
  assertEquals(outcome.code, "ECCIA-UT1-AAAAAAAA");
  assertEquals(world.certificates.all().length, 1);
  assertEquals(world.renderer.renders, []);
  assertEquals(world.mailer.sent, []);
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
  assertEquals(outcome.status, "pending");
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

Deno.test("a mail failure after the upload keeps the certificate valid and reports issued_email_delayed", async () => {
  const world = await certificateWorld();
  world.mailer.failNext(new DomainError("MAIL_DELIVERY_FAILED"));
  const outcome = await issueCertificate(
    input(),
    world.dependencies,
    CERTIFICATE_NOW,
  );
  assertEquals(outcome, {
    status: "issued_email_delayed",
    code: CODE,
    validationUrl: `${SITE}/validar-certificado.html?code=${CODE}`,
    certificateUrl: `${API}/functions/v1/download-certificate?code=${CODE}`,
  });
  const [row] = world.certificates.all();
  assertEquals(row.status, "uploaded");
  assertEquals(row.error, "MAIL_DELIVERY_FAILED");
  assertEquals(row.storagePath, `${STORAGE_ROOT}/${PDF_PATH}`);
  assertEquals(world.files.files.has(PDF_PATH), true);

  const again = await issueCertificate(
    input(),
    world.dependencies,
    CERTIFICATE_NOW,
  );
  assertEquals(again.status, "already_issued");
  assertEquals(world.renderer.renders.length, 1);
  assertEquals(world.mailer.sent, []);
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
  assertEquals(outcome.status, "issued");
  assertEquals(outcome.code, CODE);
  assertEquals(world.certificates.all().length, 2);
});
