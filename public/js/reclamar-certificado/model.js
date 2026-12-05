// @ts-check

// Pure decisions of the certificate claim page: no DOM, no network, no clock.
// The name rule mirrors the certificate table's CHECK (5 to 160 characters,
// at least one space) so the page never sends a request the API is certain to
// reject; the API stays the authority. Event slug parsing, email rules and
// the challenge messages are the registration page's, reused so the two
// pages of the funnel cannot drift.

import {
  CHALLENGE_REQUIRED,
  CHALLENGE_UNAVAILABLE,
  normalizeEmail,
  parseEventSlug,
  validateRegistration,
  waitMessage,
} from "../inscripcion/model.js";

/** @typedef {import("../core/api.js").ClaimResult} ClaimResult */

/** @typedef {{ name?: string, email?: string, challenge?: string }} FieldErrors */

/**
 * @typedef {{ ok: true, values: { name: string, email: string } }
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
 * What a successful answer shows. `pending` keeps the form so the person can
 * ask again; `ready` replaces it with the certificate links.
 *
 * @typedef {{ kind: "pending", title: string, message: string }
 *   | { kind: "ready", title: string, message: string, code: string,
 *       validationUrl: string, certificateUrl: string | null }
 * } ClaimOutcome
 */

const NAME_LENGTH = { min: 5, max: 160 };

export {
  CHALLENGE_REQUIRED,
  CHALLENGE_UNAVAILABLE,
  normalizeEmail,
  parseEventSlug,
};

/**
 * The name is written by the person, so only its spacing is normalized.
 *
 * @param {string} value
 */
export const normalizeCertificateName = (value) =>
  value.trim().replace(/\s+/gu, " ");

/**
 * @param {string} name Already normalized.
 * @returns {string | undefined}
 */
const nameError = (name) => {
  if (name.length === 0) return "Escribe tu nombre completo.";
  // PostgreSQL char_length, and so the backend, counts code points.
  const length = [...name].length;
  if (length < NAME_LENGTH.min) {
    return `El nombre debe tener al menos ${NAME_LENGTH.min} caracteres.`;
  }
  if (length > NAME_LENGTH.max) {
    return `El nombre puede tener hasta ${NAME_LENGTH.max} caracteres.`;
  }
  if (!name.includes(" ")) {
    return "Escribe tu nombre y tu apellido, tal como debe figurar en el certificado.";
  }
  return undefined;
};

/**
 * @param {string} email Already normalized.
 * @returns {string | undefined}
 */
const emailError = (email) => {
  const result = validateRegistration({
    name: "Nombre válido",
    email,
    marketingConsent: false,
  });
  return result.ok ? undefined : result.errors.email;
};

/**
 * @param {{ name: string, email: string }} input The form values as typed.
 * @returns {Validation}
 */
export const validateClaim = (input) => {
  const name = normalizeCertificateName(input.name);
  const email = normalizeEmail(input.email);
  /** @type {FieldErrors} */
  const errors = {};
  const nameProblem = nameError(name);
  if (nameProblem !== undefined) errors.name = nameProblem;
  const emailProblem = emailError(email);
  if (emailProblem !== undefined) errors.email = emailProblem;
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, values: { name, email } };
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
        target: "name",
        message:
          "Revisa el nombre y el correo: algún dato no tiene el formato esperado.",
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

/**
 * @param {Extract<ClaimResult, { ok: true }>} result
 * @returns {ClaimOutcome}
 */
export const describeClaimSuccess = (result) => {
  if (result.status === "pending") {
    return {
      kind: "pending",
      title: "Tu certificado se está generando",
      message:
        "Ya recibimos tu solicitud. Vuelve a enviar el formulario en unos minutos para descargarlo.",
    };
  }
  const ready = {
    kind: /** @type {const} */ ("ready"),
    code: result.code,
    validationUrl: result.validationUrl,
    certificateUrl: result.certificateUrl,
  };
  if (result.status === "already_issued") {
    return {
      ...ready,
      title: "Tu certificado ya estaba emitido",
      message: result.certificateUrl === null
        ? "Este certificado no tiene un archivo para descargar, pero puedes validarlo con el enlace."
        : "Puedes descargarlo de nuevo o validarlo con el enlace.",
    };
  }
  return {
    ...ready,
    title: "Tu certificado está listo",
    message: result.status === "issued_email_delayed"
      ? "Descárgalo ahora. El correo con tu certificado llegará más tarde."
      : "Descárgalo ahora; también te lo enviamos por correo electrónico.",
  };
};
