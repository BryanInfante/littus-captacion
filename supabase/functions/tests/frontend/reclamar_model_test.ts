import { assertEquals } from "../dev_deps.ts";
import {
  describeClaimError,
  describeClaimSuccess,
  normalizeCertificateName,
  validateClaim,
} from "../../../../public/js/reclamar-certificado/model.js";
import type { ClaimError } from "../../../../public/js/core/api.js";

Deno.test("the certificate name is trimmed and its inner whitespace collapsed", () => {
  assertEquals(
    normalizeCertificateName("  Ana \t María\n Pérez  "),
    "Ana María Pérez",
  );
});

Deno.test("a valid claim is normalized: name spacing and lowercase email", () => {
  assertEquals(
    validateClaim({ name: "  Ana   Pérez ", email: " Ana@Example.COM " }),
    { ok: true, values: { name: "Ana Pérez", email: "ana@example.com" } },
  );
});

Deno.test("the certificate name follows the backend rule: 5 to 160 characters with a space", async (t) => {
  const cases: [string, string, string | undefined][] = [
    ["empty", "", "Escribe tu nombre completo."],
    ["blank", "     ", "Escribe tu nombre completo."],
    [
      "one word",
      "Anamaria",
      "Escribe tu nombre y tu apellido, tal como debe figurar en el certificado.",
    ],
    [
      "too short",
      "A Pé",
      "El nombre debe tener al menos 5 caracteres.",
    ],
    ["shortest valid", "Al Li", undefined],
    ["longest valid", `${"a".repeat(79)} ${"b".repeat(80)}`, undefined],
    [
      "too long",
      `${"a".repeat(80)} ${"b".repeat(80)}`,
      "El nombre puede tener hasta 160 caracteres.",
    ],
    [
      "counts code points, not UTF-16 units",
      "😀😀 😀",
      "El nombre debe tener al menos 5 caracteres.",
    ],
  ];
  for (const [name, value, expected] of cases) {
    await t.step(name, () => {
      const result = validateClaim({ name: value, email: "ana@example.com" });
      assertEquals(result.ok ? undefined : result.errors.name, expected);
    });
  }
});

Deno.test("the email follows the registration rules and is reported next to its field", async (t) => {
  const cases: [string, string | undefined][] = [
    ["", "Escribe tu correo electrónico."],
    ["ana", "Escribe un correo válido, por ejemplo nombre@empresa.com."],
    [
      "ana@example",
      "Escribe un correo válido, por ejemplo nombre@empresa.com.",
    ],
    ["ana@example.com", undefined],
  ];
  for (const [email, expected] of cases) {
    await t.step(email || "empty", () => {
      const result = validateClaim({ name: "Ana Pérez", email });
      assertEquals(result.ok ? undefined : result.errors.email, expected);
    });
  }
});

Deno.test("both field errors are reported together", () => {
  const result = validateClaim({ name: "", email: "" });
  assertEquals(result.ok, false);
  assertEquals(
    !result.ok && Object.keys(result.errors).sort(),
    ["email", "name"],
  );
});

const failure = (error: ClaimError, retryAfterSeconds: number | null = null) =>
  ({ ok: false, error, retryAfterSeconds }) as const;

Deno.test("each claim error says where it is shown and what to do", async (t) => {
  const cases: [ClaimError, number | null, unknown][] = [
    [
      "INVALID_INPUT",
      null,
      {
        target: "name",
        message:
          "Revisa el nombre y el correo: algún dato no tiene el formato esperado.",
      },
    ],
    [
      "CHALLENGE_FAILED",
      null,
      {
        target: "challenge",
        message:
          "No pudimos confirmar la verificación de seguridad. Complétala de nuevo y vuelve a enviar.",
      },
    ],
    [
      "RATE_LIMITED",
      45,
      {
        target: "status",
        title: "Demasiados intentos",
        message: "Espera 45 segundos antes de volver a intentarlo.",
      },
    ],
    [
      "RATE_LIMITED",
      61,
      {
        target: "status",
        title: "Demasiados intentos",
        message: "Espera 2 minutos antes de volver a intentarlo.",
      },
    ],
    [
      "RATE_LIMITED",
      null,
      {
        target: "status",
        title: "Demasiados intentos",
        message: "Espera unos minutos antes de volver a intentarlo.",
      },
    ],
    [
      "NOT_REGISTERED",
      null,
      {
        target: "email",
        message:
          "No encontramos una inscripción con este correo en este evento. Usa el correo con el que te inscribiste.",
      },
    ],
    [
      "CERTIFICATE_NOT_OFFERED",
      null,
      {
        target: "status",
        title: "Este evento no emite certificado",
        message: "Este evento no tiene certificado disponible para reclamar.",
      },
    ],
    [
      "EVENT_NOT_FOUND",
      null,
      {
        target: "status",
        title: "Evento no disponible",
        message: "Este evento ya no está disponible.",
      },
    ],
    [
      "CERTIFICATE_GENERATION_FAILED",
      null,
      {
        target: "status",
        title: "No pudimos generar tu certificado",
        message:
          "Fue un problema temporal. Inténtalo de nuevo en unos minutos.",
      },
    ],
    [
      "NETWORK_ERROR",
      null,
      {
        target: "status",
        title: "No pudimos conectar",
        message: "Revisa tu conexión a internet e inténtalo de nuevo.",
      },
    ],
    [
      "INTERNAL_ERROR",
      null,
      {
        target: "status",
        title: "No pudimos procesar tu solicitud",
        message: "Inténtalo de nuevo en unos minutos.",
      },
    ],
    [
      "UNEXPECTED_RESPONSE",
      null,
      {
        target: "status",
        title: "No pudimos procesar tu solicitud",
        message: "Inténtalo de nuevo en unos minutos.",
      },
    ],
  ];
  for (const [error, wait, expected] of cases) {
    await t.step(`${error} ${wait ?? ""}`, () => {
      assertEquals(describeClaimError(failure(error, wait)), expected);
    });
  }
});

const CODE = "UT1-0123ABCD";
const VALIDATION = "https://site.example/validar-certificado.html?code=" + CODE;
const DOWNLOAD = "https://api.example/download-certificate?code=" + CODE;

const success = (
  status: "issued" | "already_issued" | "pending" | "issued_email_delayed",
  certificateUrl: string | null = DOWNLOAD,
) =>
  ({
    ok: true,
    status,
    code: CODE,
    validationUrl: VALIDATION,
    certificateUrl,
  }) as const;

Deno.test("a pending certificate asks to try again later and offers no links", () => {
  assertEquals(describeClaimSuccess(success("pending")), {
    kind: "pending",
    title: "Tu certificado se está generando",
    message:
      "Ya recibimos tu solicitud. Vuelve a enviar el formulario en unos minutos para descargarlo.",
  });
});

Deno.test("an issued certificate offers download, validation and its code", async (t) => {
  const base = {
    kind: "ready",
    code: CODE,
    validationUrl: VALIDATION,
  } as const;
  await t.step("issued", () => {
    assertEquals(describeClaimSuccess(success("issued")), {
      ...base,
      title: "Tu certificado está listo",
      message:
        "Descárgalo ahora; también te lo enviamos por correo electrónico.",
      certificateUrl: DOWNLOAD,
    });
  });
  await t.step("already issued", () => {
    assertEquals(describeClaimSuccess(success("already_issued")), {
      ...base,
      title: "Tu certificado ya estaba emitido",
      message: "Puedes descargarlo de nuevo o validarlo con el enlace.",
      certificateUrl: DOWNLOAD,
    });
  });
  await t.step("email delayed", () => {
    assertEquals(describeClaimSuccess(success("issued_email_delayed")), {
      ...base,
      title: "Tu certificado está listo",
      message:
        "Descárgalo ahora. El correo con tu certificado llegará más tarde.",
      certificateUrl: DOWNLOAD,
    });
  });
  await t.step("already issued without a stored file", () => {
    assertEquals(describeClaimSuccess(success("already_issued", null)), {
      ...base,
      title: "Tu certificado ya estaba emitido",
      message:
        "Este certificado no tiene un archivo para descargar, pero puedes validarlo con el enlace.",
      certificateUrl: null,
    });
  });
});
