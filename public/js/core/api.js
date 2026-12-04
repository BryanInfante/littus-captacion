// @ts-check

// The single api client of the public site: every request to the backend goes
// through here, and this is the only module that knows endpoint paths and
// database column names. Untrusted responses are parsed once into the shapes
// below; pages never see raw rows or status codes.

import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from "./config.js";

/** @typedef {"webinar" | "curso"} EventType */

/**
 * An active event as the public catalog publishes it.
 *
 * @typedef {object} PublicEvent
 * @property {string} code
 * @property {string} title
 * @property {EventType | null} type
 * @property {string | null} summary
 * @property {string | null} dateText
 * @property {string | null} date ISO calendar date (YYYY-MM-DD).
 * @property {string | null} duration
 * @property {Date | null} registrationOpensAt
 * @property {Date | null} registrationClosesAt
 * @property {boolean} requiresInspectorProfile
 */

/**
 * @typedef {object} RegistrationRequest
 * @property {string} eventCode
 * @property {string} name
 * @property {string} email
 * @property {boolean} marketingConsent
 * @property {string} challengeToken
 * @property {InspectorProfileRequest | undefined} [inspectorProfile]
 */

/**
 * @typedef {object} InspectorProfileRequest
 * @property {string} nombres
 * @property {string} apellidos
 * @property {string} documento
 * @property {string} pais
 * @property {string} celular
 * @property {number} experienciaAnios
 * @property {string} empleadorDeclarado
 * @property {boolean} sinEmpleador
 * @property {boolean} consentimientoDatos
 * @property {File} foto
 */

/**
 * The error codes of public-api, plus the two ways a request can fail outside
 * that contract.
 *
 * @typedef {"INVALID_INPUT" | "CHALLENGE_FAILED" | "EVENT_NOT_FOUND"
 *   | "ALREADY_REGISTERED" | "REGISTRATION_CLOSED" | "RATE_LIMITED"
 *   | "INTERNAL_ERROR" | "NETWORK_ERROR" | "UNEXPECTED_RESPONSE"
 *   | "INSPECTOR_PROFILE_REQUIRED" | "INSPECTOR_PROFILE_UNEXPECTED"
 *   | "INSPECTOR_PROFILE_IN_PROGRESS" | "PAYLOAD_TOO_LARGE"
 *   | "PHOTO_UPLOAD_FAILED"
 * } RegistrationError
 */

/**
 * @typedef {{ ok: true }
 *   | { ok: false, error: RegistrationError, retryAfterSeconds: number | null }
 * } RegistrationResult
 */

/**
 * @typedef {object} ClaimRequest
 * @property {string} eventCode
 * @property {string} name The full name exactly as it must appear on the certificate.
 * @property {string} email
 * @property {string} challengeToken
 */

/** @typedef {"issued" | "already_issued" | "pending" | "issued_email_delayed"} ClaimStatus */

/**
 * The error codes of the certificates group, plus the two ways a request can
 * fail outside that contract.
 *
 * @typedef {"INVALID_INPUT" | "CHALLENGE_FAILED" | "NOT_REGISTERED"
 *   | "EVENT_NOT_FOUND" | "CERTIFICATE_NOT_OFFERED" | "RATE_LIMITED"
 *   | "INTERNAL_ERROR" | "CERTIFICATE_GENERATION_FAILED" | "NETWORK_ERROR"
 *   | "UNEXPECTED_RESPONSE"
 * } ClaimError
 */

/**
 * `certificateUrl` is null only for an already issued certificate that has no
 * stored PDF (it still validates).
 *
 * @typedef {{ ok: true, status: ClaimStatus, code: string,
 *     validationUrl: string, certificateUrl: string | null }
 *   | { ok: false, error: ClaimError, retryAfterSeconds: number | null }
 * } ClaimResult
 */

/** @typedef {(input: string, init?: RequestInit) => Promise<Response>} Fetch */

const CATALOG_COLUMNS = [
  "masterclass_codigo",
  "event_title",
  "tipo",
  "resumen",
  "fecha_texto",
  "fecha_evento",
  "duracion",
  "inscripcion_abre_en",
  "inscripcion_cierra_en",
  "requiere_ficha_inspector",
].join(",");

/** @type {Readonly<Record<string, number>>} */
const ERROR_STATUS = {
  INVALID_INPUT: 400,
  CHALLENGE_FAILED: 403,
  EVENT_NOT_FOUND: 404,
  ALREADY_REGISTERED: 409,
  REGISTRATION_CLOSED: 409,
  RATE_LIMITED: 429,
  INTERNAL_ERROR: 500,
  INSPECTOR_PROFILE_REQUIRED: 400,
  INSPECTOR_PROFILE_UNEXPECTED: 400,
  INSPECTOR_PROFILE_IN_PROGRESS: 409,
  PAYLOAD_TOO_LARGE: 413,
  PHOTO_UPLOAD_FAILED: 502,
};

/** @type {Readonly<Record<string, number>>} */
const CLAIM_ERROR_STATUS = {
  INVALID_INPUT: 400,
  CHALLENGE_FAILED: 403,
  NOT_REGISTERED: 403,
  EVENT_NOT_FOUND: 404,
  CERTIFICATE_NOT_OFFERED: 409,
  RATE_LIMITED: 429,
  INTERNAL_ERROR: 500,
  CERTIFICATE_GENERATION_FAILED: 502,
};

/** @type {readonly ClaimStatus[]} */
const CLAIM_STATUSES = [
  "issued",
  "already_issued",
  "pending",
  "issued_email_delayed",
];

/** The catalog could not be read; the page cannot tell whether the event exists. */
export class CatalogUnavailableError extends Error {
  /** @param {string} message */
  constructor(message) {
    super(message);
    this.name = "CatalogUnavailableError";
  }
}

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
const isRecord = (value) =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * @param {Record<string, unknown>} row
 * @param {string} column
 * @returns {string | null}
 */
const optionalText = (row, column) => {
  const value = row[column];
  if (value === null) return null;
  if (typeof value !== "string") {
    throw new CatalogUnavailableError(`Unexpected ${column}`);
  }
  return value;
};

/**
 * @param {Record<string, unknown>} row
 * @param {string} column
 * @returns {Date | null}
 */
const optionalInstant = (row, column) => {
  const value = optionalText(row, column);
  if (value === null) return null;
  const instant = new Date(value);
  if (Number.isNaN(instant.getTime())) {
    throw new CatalogUnavailableError(`Unexpected ${column}`);
  }
  return instant;
};

/**
 * @param {unknown} row
 * @param {string} code
 * @returns {PublicEvent}
 */
const parseCatalogRow = (row, code) => {
  if (!isRecord(row) || row.masterclass_codigo !== code) {
    throw new CatalogUnavailableError("Unexpected catalog row");
  }
  const title = row.event_title;
  if (typeof title !== "string") {
    throw new CatalogUnavailableError("Unexpected event_title");
  }
  const type = optionalText(row, "tipo");
  if (type !== null && type !== "webinar" && type !== "curso") {
    throw new CatalogUnavailableError("Unexpected tipo");
  }
  const requiresInspectorProfile = row.requiere_ficha_inspector;
  if (typeof requiresInspectorProfile !== "boolean") {
    throw new CatalogUnavailableError("Unexpected requiere_ficha_inspector");
  }
  return {
    code,
    title,
    type,
    summary: optionalText(row, "resumen"),
    dateText: optionalText(row, "fecha_texto"),
    date: optionalText(row, "fecha_evento"),
    duration: optionalText(row, "duracion"),
    registrationOpensAt: optionalInstant(row, "inscripcion_abre_en"),
    registrationClosesAt: optionalInstant(row, "inscripcion_cierra_en"),
    requiresInspectorProfile,
  };
};

/**
 * Retry-After from public-api is always whole seconds; an HTTP date or any
 * other value is treated as unknown rather than guessed.
 *
 * @param {Response} response
 * @returns {number | null}
 */
const retryAfterSeconds = (response) => {
  const value = response.headers.get("retry-after")?.trim() ?? "";
  if (!/^\d+$/.test(value)) return null;
  const seconds = Number(value);
  return seconds > 0 ? seconds : null;
};

/**
 * @param {Response} response
 * @param {Readonly<Record<string, number>>} statusByCode The codes of one
 *   endpoint with the status each is sent with.
 * @returns {Promise<string>} A code of the table, or one of
 *   RATE_LIMITED, INTERNAL_ERROR and UNEXPECTED_RESPONSE.
 */
const errorCode = async (response, statusByCode) => {
  /** @type {unknown} */
  let body = null;
  try {
    body = await response.json();
  } catch {
    // A body that is not JSON is classified by its status alone.
  }
  const code = isRecord(body) ? body.error : undefined;
  // A code counts only with the status public-api sends it with, so an error
  // page from a gateway cannot pass for a business answer.
  if (typeof code === "string" && statusByCode[code] === response.status) {
    return code;
  }
  if (response.status === 429) return "RATE_LIMITED";
  if (response.status >= 500) return "INTERNAL_ERROR";
  return "UNEXPECTED_RESPONSE";
};

/**
 * @param {Response} response
 * @returns {Promise<RegistrationError>}
 */
const registrationError = async (
  response,
) => /** @type {RegistrationError} */ (await errorCode(response, ERROR_STATUS));

/**
 * @param {Response} response
 * @returns {Promise<ClaimError>}
 */
const claimError = async (
  response,
) => /** @type {ClaimError} */ (await errorCode(response, CLAIM_ERROR_STATUS));

/**
 * Links that reach the page as hrefs must be absolute http(s) URLs.
 *
 * @param {unknown} value
 * @returns {value is string}
 */
const isWebUrl = (value) => {
  if (typeof value !== "string") return false;
  try {
    const { protocol } = new URL(value);
    return protocol === "https:" || protocol === "http:";
  } catch {
    return false;
  }
};

/**
 * @param {unknown} body
 * @returns {ClaimResult}
 */
const parseClaimBody = (body) => {
  if (!isRecord(body)) return UNEXPECTED_CLAIM;
  const { status, codigo_certificado: code } = body;
  const validationUrl = body.validation_url;
  const certificateUrl = body.certificate_url;
  if (
    typeof status !== "string" ||
    !CLAIM_STATUSES.includes(/** @type {ClaimStatus} */ (status)) ||
    typeof code !== "string" || code.length === 0 ||
    !isWebUrl(validationUrl)
  ) {
    return UNEXPECTED_CLAIM;
  }
  /** @type {string | null} */
  let download = null;
  if (certificateUrl === null) {
    if (status !== "already_issued") return UNEXPECTED_CLAIM;
  } else if (isWebUrl(certificateUrl)) {
    download = certificateUrl;
  } else {
    return UNEXPECTED_CLAIM;
  }
  return {
    ok: true,
    status: /** @type {ClaimStatus} */ (status),
    code,
    validationUrl,
    certificateUrl: download,
  };
};

/** @type {ClaimResult} */
const UNEXPECTED_CLAIM = {
  ok: false,
  error: "UNEXPECTED_RESPONSE",
  retryAfterSeconds: null,
};

/**
 * @param {Fetch} fetchFn Injected so tests never reach the network. Called
 *   as a plain function: some browsers reject `fetch` invoked as a method of
 *   another object.
 */
export const createApiClient = (fetchFn) => ({
  /**
   * @param {string} code The event's `masterclass_codigo`.
   * @returns {Promise<PublicEvent | null>} null when no active event has the code.
   * @throws {CatalogUnavailableError}
   */
  fetchPublicEvent: async (code) => {
    const url = new URL(`${SUPABASE_URL}/rest/v1/eccia_eventos_publicos`);
    url.searchParams.set("masterclass_codigo", `eq.${code}`);
    url.searchParams.set("select", CATALOG_COLUMNS);
    /** @type {Response} */
    let response;
    /** @type {unknown} */
    let rows;
    try {
      response = await fetchFn(url.href, {
        method: "GET",
        headers: {
          accept: "application/json",
          apikey: SUPABASE_PUBLISHABLE_KEY,
        },
      });
      rows = response.ok ? await response.json() : null;
    } catch {
      throw new CatalogUnavailableError("Catalog request failed");
    }
    if (!response.ok) {
      throw new CatalogUnavailableError(`Catalog status ${response.status}`);
    }
    if (!Array.isArray(rows) || rows.length > 1) {
      throw new CatalogUnavailableError("Unexpected catalog response");
    }
    return rows.length === 0 ? null : parseCatalogRow(rows[0], code);
  },

  /**
   * @param {RegistrationRequest} registration
   * @returns {Promise<RegistrationResult>}
   */
  register: async (registration) => {
    /** @type {Response} */
    let response;
    const inspectorProfile = registration.inspectorProfile;
    /** @type {BodyInit} */
    let body;
    /** @type {HeadersInit} */
    let headers;
    if (inspectorProfile === undefined) {
      headers = { "content-type": "application/json" };
      body = JSON.stringify({
        event_code: registration.eventCode,
        nombre: registration.name,
        correo: registration.email,
        marketing_consent: registration.marketingConsent,
        challenge_token: registration.challengeToken,
      });
    } else {
      const form = new FormData();
      form.set("event_code", registration.eventCode);
      form.set("correo", registration.email);
      form.set("challenge_token", registration.challengeToken);
      form.set("marketing_consent", String(registration.marketingConsent));
      form.set("nombres", inspectorProfile.nombres);
      form.set("apellidos", inspectorProfile.apellidos);
      form.set("documento", inspectorProfile.documento);
      form.set("pais", inspectorProfile.pais);
      form.set("celular", inspectorProfile.celular);
      form.set("experiencia_anios", String(inspectorProfile.experienciaAnios));
      form.set("empleador_declarado", inspectorProfile.empleadorDeclarado);
      form.set("sin_empleador", String(inspectorProfile.sinEmpleador));
      form.set(
        "consentimiento_datos",
        String(inspectorProfile.consentimientoDatos),
      );
      form.set("foto", inspectorProfile.foto, inspectorProfile.foto.name);
      headers = {};
      body = form;
    }
    try {
      response = await fetchFn(
        `${SUPABASE_URL}/functions/v1/public-api/registrations`,
        {
          method: "POST",
          headers,
          body,
        },
      );
    } catch {
      return { ok: false, error: "NETWORK_ERROR", retryAfterSeconds: null };
    }
    if (response.status === 201) return { ok: true };
    const error = await registrationError(response);
    return {
      ok: false,
      error,
      retryAfterSeconds: error === "RATE_LIMITED"
        ? retryAfterSeconds(response)
        : null,
    };
  },

  /**
   * @param {ClaimRequest} claim
   * @returns {Promise<ClaimResult>}
   */
  claimCertificate: async (claim) => {
    /** @type {Response} */
    let response;
    try {
      response = await fetchFn(
        `${SUPABASE_URL}/functions/v1/certificates/claims`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            event_code: claim.eventCode,
            nombre_completo: claim.name,
            correo: claim.email,
            challenge_token: claim.challengeToken,
          }),
        },
      );
    } catch {
      return { ok: false, error: "NETWORK_ERROR", retryAfterSeconds: null };
    }
    if (response.status === 200) {
      /** @type {unknown} */
      let body = null;
      try {
        body = await response.json();
      } catch {
        // A success that is not JSON breaks the contract.
      }
      return parseClaimBody(body);
    }
    const error = await claimError(response);
    return {
      ok: false,
      error,
      retryAfterSeconds: error === "RATE_LIMITED"
        ? retryAfterSeconds(response)
        : null,
    };
  },
});
