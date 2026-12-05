import { assertEquals } from "../dev_deps.ts";
import {
  describeClaimError,
  describeClaimSuccess,
  validateClaim,
} from "../../../../public/js/reclamar-certificado/model.js";
import type { ClaimError } from "../../../../public/js/core/api.js";

Deno.test("a valid claim is the lowercase email only: the name comes from the registration", () => {
  assertEquals(
    validateClaim({ email: " Ana@Example.COM " }),
    { ok: true, values: { email: "ana@example.com" } },
  );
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
      const result = validateClaim({ email });
      assertEquals(result.ok ? undefined : result.errors.email, expected);
    });
  }
});

const failure = (error: ClaimError, retryAfterSeconds: number | null = null) =>
  ({ ok: false, error, retryAfterSeconds }) as const;

Deno.test("each claim error says where it is shown and what to do", async (t) => {
  const cases: [ClaimError, number | null, unknown][] = [
    [
      "INVALID_INPUT",
      null,
      {
        target: "email",
        message: "Revisa el correo: no tiene el formato esperado.",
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
      "REGISTRATION_NAME_INCOMPLETE",
      null,
      {
        target: "status",
        title: "Tu inscripción no tiene tu nombre completo",
        message:
          "El certificado se emite con el nombre y el apellido de tu inscripción. Responde al correo de confirmación de tu inscripción para completarlo.",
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

const success = (
  status: "issued" | "already_issued" | "pending" | "issued_email_delayed",
) => ({ ok: true, status }) as const;

Deno.test("a certificate not yet sent keeps the form with a notice", async (t) => {
  await t.step("pending", () => {
    assertEquals(describeClaimSuccess(success("pending")), {
      kind: "notice",
      title: "Tu certificado se está generando",
      message:
        "Ya recibimos tu solicitud. Te llegará en unos minutos al correo con el que te inscribiste.",
    });
  });
  await t.step("email delayed", () => {
    assertEquals(describeClaimSuccess(success("issued_email_delayed")), {
      kind: "notice",
      title: "Tu certificado está emitido",
      message:
        "No pudimos enviarlo por correo en este momento. Vuelve a enviar el formulario en unos minutos para recibirlo.",
    });
  });
});

Deno.test("a sent certificate points to the registered inbox, never to a link", async (t) => {
  await t.step("issued", () => {
    assertEquals(describeClaimSuccess(success("issued")), {
      kind: "sent",
      title: "Tu certificado está listo",
      message:
        "Te lo enviamos al correo con el que te inscribiste. Si no lo ves, revisa la carpeta de spam.",
    });
  });
  await t.step("already issued", () => {
    assertEquals(describeClaimSuccess(success("already_issued")), {
      kind: "sent",
      title: "Tu certificado ya estaba emitido",
      message:
        "Te lo enviamos de nuevo al correo con el que te inscribiste. Si no lo ves, revisa la carpeta de spam.",
    });
  });
});
