import { assertEquals, assertThrows } from "../dev_deps.ts";
import {
  type Certificate,
  CERTIFICATE_RENDERING_STALE_MS,
  certificatePdfPath,
  certificateStoredPath,
  certificateTemplatePath,
  decideClaim,
  downloadUrl,
  newCertificateCode,
  printedNameFromRegistration,
  requireCertificatePrefix,
  validationUrl,
} from "../../_shared/domain/certificate.ts";
import { DomainError } from "../../_shared/domain/errors.ts";

const NOW = new Date("2026-12-04T15:00:00.000Z");

const row = (overrides: Partial<Certificate> = {}): Certificate => ({
  id: "certificate-1",
  eventCode: "scan-a",
  email: "ana@example.invalid",
  name: "Ana Pérez",
  registrationId: "registration-1",
  code: "ECCIA-UT1-0A1B2C3D",
  validationUrl: "https://site.example.invalid/validar-certificado.html?code=X",
  storagePath: null,
  status: "rendering",
  renderingStartedAt: NOW,
  attempts: 1,
  error: null,
  ...overrides,
});

const code = (
  error: unknown,
) => (error instanceof DomainError ? error.code : "");

Deno.test("the printed name is the registered one with whitespace collapsed, five to 160 characters with a space", () => {
  assertEquals(
    printedNameFromRegistration("  Ana \t  María\n Pérez "),
    "Ana María Pérez",
  );
  assertEquals(printedNameFromRegistration("Ana B"), "Ana B");
  assertEquals(
    [...printedNameFromRegistration(`${"a".repeat(79)} ${"b".repeat(80)}`)]
      .length,
    160,
  );
  for (
    const invalid of [
      "Ana",
      "Ana ",
      "AnaMaria",
      "A B",
      `${"a".repeat(80)} ${"b".repeat(80)}`,
      "",
      "   ",
    ]
  ) {
    const error = assertThrows(
      () => printedNameFromRegistration(invalid),
      DomainError,
    );
    assertEquals(code(error), "REGISTRATION_NAME_INCOMPLETE");
  }
});

Deno.test("a printed name counts code points like the database check", () => {
  assertEquals(printedNameFromRegistration("😀😀 😀😀"), "😀😀 😀😀");
});

Deno.test("the certificate code is the event prefix plus eight uppercase hex digits", () => {
  assertEquals(
    newCertificateCode(
      "ECCIA-UT1-",
      new Uint8Array([0x0a, 0x1b, 0xcd, 0xef, 0xff]),
    ),
    "ECCIA-UT1-0A1BCDEF",
  );
  assertEquals(
    newCertificateCode("LEYV-PMM-", new Uint8Array([0, 0, 0, 1])),
    "LEYV-PMM-00000001",
  );
  assertThrows(
    () => newCertificateCode("ECCIA-UT1-", new Uint8Array([1, 2, 3])),
    RangeError,
  );
});

Deno.test("only an active event with a certificate prefix offers certificates", () => {
  const event = {
    code: "scan-a",
    active: true,
    registrationOpensAt: null,
    registrationClosesAt: null,
    certificatePrefix: "ECCIA-UT1-",
  };
  assertEquals(requireCertificatePrefix(event), "ECCIA-UT1-");
  assertEquals(
    code(assertThrows(() => requireCertificatePrefix(null), DomainError)),
    "EVENT_NOT_FOUND",
  );
  assertEquals(
    code(
      assertThrows(
        () => requireCertificatePrefix({ ...event, active: false }),
        DomainError,
      ),
    ),
    "EVENT_NOT_FOUND",
  );
  for (const certificatePrefix of [null, undefined]) {
    assertEquals(
      code(
        assertThrows(
          () => requireCertificatePrefix({ ...event, certificatePrefix }),
          DomainError,
        ),
      ),
      "CERTIFICATE_NOT_OFFERED",
    );
  }
});

Deno.test("claims decide create, already issued, pending or retry from the stored row", () => {
  assertEquals(decideClaim(null, NOW), { kind: "create" });
  for (const status of ["uploaded", "emailed", "external"] as const) {
    const certificate = row({ status });
    assertEquals(decideClaim(certificate, NOW), {
      kind: "already_issued",
      certificate,
    });
  }
  const fresh = row({
    status: "rendering",
    renderingStartedAt: new Date(NOW.getTime() - 1000),
  });
  assertEquals(decideClaim(fresh, NOW), {
    kind: "pending",
    certificate: fresh,
  });
  for (const status of ["failed", "pending"] as const) {
    const certificate = row({ status });
    assertEquals(decideClaim(certificate, NOW), { kind: "retry", certificate });
  }
});

Deno.test("a rendering row is stale only after two minutes", () => {
  assertEquals(CERTIFICATE_RENDERING_STALE_MS, 120_000);
  const at = (ms: number) =>
    decideClaim(
      row({
        status: "rendering",
        renderingStartedAt: new Date(NOW.getTime() - ms),
      }),
      NOW,
    ).kind;
  assertEquals(at(119_000), "pending");
  assertEquals(at(120_000), "pending");
  assertEquals(at(120_001), "retry");
  assertEquals(
    decideClaim(row({ status: "rendering", renderingStartedAt: null }), NOW)
      .kind,
    "retry",
  );
});

Deno.test("a row without a code is retried unless it was issued elsewhere", () => {
  assertEquals(
    decideClaim(row({ status: "rendering", code: null }), NOW).kind,
    "retry",
  );
  assertEquals(
    decideClaim(row({ status: "uploaded", code: null }), NOW).kind,
    "retry",
  );
  assertThrows(() => decideClaim(row({ status: "external", code: null }), NOW));
});

Deno.test("storage paths derive from the event, the issuance year and the root", () => {
  assertEquals(certificateTemplatePath("scan-a"), "plantillas/scan-a.pdf");
  assertEquals(
    certificatePdfPath(
      "scan-a",
      new Date("2026-12-31T23:59:59.000Z"),
      "ECCIA-UT1-0A1B2C3D",
    ),
    "certificados/scan-a/2026/ECCIA-UT1-0A1B2C3D.pdf",
  );
  assertEquals(
    certificatePdfPath(
      "scan-a",
      new Date("2027-01-01T00:00:00.000Z"),
      "ECCIA-UT1-0A1B2C3D",
    ),
    "certificados/scan-a/2027/ECCIA-UT1-0A1B2C3D.pdf",
  );
  assertEquals(
    certificateStoredPath("Littus/ECCIA", "certificados/scan-a/2026/C.pdf"),
    "Littus/ECCIA/certificados/scan-a/2026/C.pdf",
  );
});

Deno.test("frozen public URLs keep the printed validation and download shapes", () => {
  assertEquals(
    validationUrl("https://site.example.invalid", "ECCIA-UT1-0A1B2C3D"),
    "https://site.example.invalid/validar-certificado.html?code=ECCIA-UT1-0A1B2C3D",
  );
  assertEquals(
    downloadUrl("https://project.example.invalid", "ECCIA-UT1-0A1B2C3D"),
    "https://project.example.invalid/functions/v1/download-certificate?code=ECCIA-UT1-0A1B2C3D",
  );
});
