// @ts-check

// Pure decisions of the certificate claim page: no DOM, no network, no clock.
// The claim asks for the email only: the certificate is printed with the
// registered name and reaches only the registered inbox, so whoever claims
// never chooses the name nor sees the certificate. Event slug parsing, email
// rules and the challenge messages are the registration page's, reused so the
// two pages of the funnel cannot drift.

import {
  CHALLENGE_REQUIRED,
  CHALLENGE_UNAVAILABLE,
  normalizeEmail,
  parseEventSlug,
  validateRegistration,
  waitMessage,
} from "../inscripcion/model.js";

/** @typedef {import("../core/api.js").ClaimResult} ClaimResult */

/** @typedef {{ email?: string, challenge?: string }} FieldErrors */

/**
 * @typedef {{ ok: true, values: { email: string } }
 *   | { ok: false, errors: FieldErrors }} Validation
 */

/**
 * Where an API error is shown: next to a field, or in the form's status.
 *
 * @typedef {{ target: keyof FieldErrors, message: string }
 *   | { target: "status", title: string, message: string }
 * } Feedback
 */

/**
 * What a successful answer shows. `notice` keeps the form so the person can
 * ask again; `sent` replaces it with a pointer to the registered inbox.
 *
 * @typedef {{ kind: "notice", title: string, message: string }
 *   | { kind: "sent", title: string, message: string }
 * } ClaimOutcome
 */

export {
  CHALLENGE_REQUIRED,
  CHALLENGE_UNAVAILABLE,
  normalizeEmail,
  parseEventSlug,
};

/**
 * @param {string} email Already normalized.
 * @returns {string | undefined}
 */
const emailError = (email) => {
  // Only the email rule of the registration form applies here.
  const result = validateRegistration({
    name: "Nombre válido",
    email,
    marketingConsent: false,
  });
  return result.ok ? undefined : result.errors.email;
};

/**
 * @param {{ email: string }} input The form value as typed.
 * @returns {Validation}
 */
export const validateClaim = (input) => {
  const email = normalizeEmail(input.email);
  const problem = emailError(email);
  return problem === undefined
    ? { ok: true, values: { email } }
    : { ok: false, errors: { email: problem } };
};

const RETRY_LATER = "Inténtalo de nuevo en unos minutos.";

/**
 * @param {Extract<ClaimResult, { ok: false }>} result
 * @returns {Feedback}
 */
export const describeClaimError = (result) => {
  switch (result.error) {
    case "INVALID_INPUT":
      return {
        target: "email",
        message: "Revisa el correo: no tiene el formato esperado.",
      };
    case "CHALLENGE_FAILED":
      return {
        target: "challenge",
        message:
          "No pudimos confirmar la verificación de seguridad. Complétala de nuevo y vuelve a enviar.",
      };
    case "NOT_REGISTERED":
      return {
        target: "email",
        message:
          "No encontramos una inscripción con este correo en este evento. Usa el correo con el que te inscribiste.",
      };
    case "RATE_LIMITED":
      return {
        target: "status",
        title: "Demasiados intentos",
        message: waitMessage(result.retryAfterSeconds),
      };
    case "CERTIFICATE_NOT_OFFERED":
      return {
        target: "status",
        title: "Este evento no emite certificado",
        message: "Este evento no tiene certificado disponible para reclamar.",
      };
    case "REGISTRATION_NAME_INCOMPLETE":
      return {
        target: "status",
        title: "Tu inscripción no tiene tu nombre completo",
        message:
          "El certificado se emite con el nombre y el apellido de tu inscripción. Responde al correo de confirmación de tu inscripción para completarlo.",
      };
    case "EVENT_NOT_FOUND":
      return {
        target: "status",
        title: "Evento no disponible",
        message: "Este evento ya no está disponible.",
      };
    case "CERTIFICATE_GENERATION_FAILED":
      return {
        target: "status",
        title: "No pudimos generar tu certificado",
        message: `Fue un problema temporal. ${RETRY_LATER}`,
      };
    case "NETWORK_ERROR":
      return {
        target: "status",
        title: "No pudimos conectar",
        message: "Revisa tu conexión a internet e inténtalo de nuevo.",
      };
    case "INTERNAL_ERROR":
    case "UNEXPECTED_RESPONSE":
      return {
        target: "status",
        title: "No pudimos procesar tu solicitud",
        message: RETRY_LATER,
      };
  }
};

const SPAM_HINT = "Si no lo ves, revisa la carpeta de spam.";

/**
 * @param {Extract<ClaimResult, { ok: true }>} result
 * @returns {ClaimOutcome}
 */
export const describeClaimSuccess = (result) => {
  switch (result.status) {
    case "pending":
      return {
        kind: "notice",
        title: "Tu certificado se está generando",
        message:
          "Ya recibimos tu solicitud. Te llegará en unos minutos al correo con el que te inscribiste.",
      };
    case "issued_email_delayed":
      return {
        kind: "notice",
        title: "Tu certificado está emitido",
        message:
          "No pudimos enviarlo por correo en este momento. Vuelve a enviar el formulario en unos minutos para recibirlo.",
      };
    case "issued":
      return {
        kind: "sent",
        title: "Tu certificado está listo",
        message:
          `Te lo enviamos al correo con el que te inscribiste. ${SPAM_HINT}`,
      };
    case "already_issued":
      return {
        kind: "sent",
        title: "Tu certificado ya estaba emitido",
        message:
          `Te lo enviamos de nuevo al correo con el que te inscribiste. ${SPAM_HINT}`,
      };
  }
};
