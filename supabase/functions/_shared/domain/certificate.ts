import type { Event } from "./event.ts";
import { DomainError } from "./errors.ts";

// A healthy render, upload and email cycle takes seconds. A row that stays in
// `rendering` longer belonged to an attempt that crashed at the platform level
// (its catch never ran), so it is retried instead of reported as pending forever.
export const CERTIFICATE_RENDERING_STALE_MS = 2 * 60 * 1000;

export type CertificateStatus =
  | "pending"
  | "rendering"
  | "uploaded"
  | "emailed"
  | "failed"
  // Issued outside this system: valid and verifiable, with no stored PDF.
  | "external";

export type Certificate = {
  readonly id: string;
  readonly eventCode: string;
  readonly email: string;
  readonly name: string;
  readonly registrationId: string | null;
  readonly code: string | null;
  readonly validationUrl: string | null;
  // Full path relative to the WebDAV root, as `download-certificate` reads it.
  readonly storagePath: string | null;
  readonly status: CertificateStatus;
  readonly renderingStartedAt: Date | null;
  readonly attempts: number;
  readonly error: string | null;
};

const MIN_NAME_LENGTH = 5;
const MAX_NAME_LENGTH = 160;

// The printed name is the registered one, never what a claimant types: anyone
// who knows a registered address may claim, so the claim must not choose the
// name. Same rule as the table's CHECK (a full name, whitespace normalized); a
// registered name that breaks it is the registration's problem, not bad input.
export const printedNameFromRegistration = (registeredName: string): string => {
  const value = registeredName.trim().replace(/\s+/g, " ");
  // PostgreSQL char_length counts code points, not UTF-16 code units.
  const length = [...value].length;
  if (
    length < MIN_NAME_LENGTH || length > MAX_NAME_LENGTH || !value.includes(" ")
  ) {
    throw new DomainError("REGISTRATION_NAME_INCOMPLETE");
  }
  return value;
};

const CODE_RANDOM_BYTES = 4;

// The randomness is a value, never read here, so codes are testable.
export const newCertificateCode = (
  prefix: string,
  randomBytes: Uint8Array,
): string => {
  if (randomBytes.length < CODE_RANDOM_BYTES) {
    throw new RangeError("Certificate code needs four random bytes");
  }
  const token = Array.from(
    randomBytes.slice(0, CODE_RANDOM_BYTES),
    (byte) => byte.toString(16).padStart(2, "0"),
  ).join("").toUpperCase();
  return `${prefix}${token}`;
};

// An event offers certificates when it is active and carries a code prefix.
export const requireCertificatePrefix = (event: Event | null): string => {
  if (event === null || !event.active) throw new DomainError("EVENT_NOT_FOUND");
  if (
    event.certificatePrefix === undefined || event.certificatePrefix === null
  ) {
    throw new DomainError("CERTIFICATE_NOT_OFFERED");
  }
  return event.certificatePrefix;
};

export type ClaimDecision =
  | { readonly kind: "create" }
  | { readonly kind: "already_issued"; readonly certificate: Certificate }
  | { readonly kind: "pending"; readonly certificate: Certificate }
  | { readonly kind: "retry"; readonly certificate: Certificate };

const isRenderingStale = (startedAt: Date | null, now: Date): boolean =>
  startedAt === null ||
  now.getTime() - startedAt.getTime() > CERTIFICATE_RENDERING_STALE_MS;

export const decideClaim = (
  existing: Certificate | null,
  now: Date,
): ClaimDecision => {
  if (existing === null) return { kind: "create" };
  switch (existing.status) {
    case "external":
      // Never touched: it has no PDF to render and its code is already public.
      if (existing.code === null) {
        throw new Error("External certificate has no code");
      }
      return { kind: "already_issued", certificate: existing };
    case "uploaded":
    case "emailed":
      return existing.code === null
        ? { kind: "retry", certificate: existing }
        : { kind: "already_issued", certificate: existing };
    case "rendering":
      return existing.code !== null &&
          !isRenderingStale(existing.renderingStartedAt, now)
        ? { kind: "pending", certificate: existing }
        : { kind: "retry", certificate: existing };
    case "pending":
    case "failed":
      return { kind: "retry", certificate: existing };
  }
};

// Paths relative to the configured storage root.
export const certificateTemplatePath = (eventCode: string): string =>
  `plantillas/${eventCode}.pdf`;

export const certificatePdfPath = (
  eventCode: string,
  issuedAt: Date,
  code: string,
): string =>
  `certificados/${eventCode}/${issuedAt.getUTCFullYear()}/${code}.pdf`;

// `download-certificate` reads the stored path from the WebDAV root, so the
// row keeps the root in front of the path the storage adapter resolves itself.
export const certificateStoredPath = (
  rootDirectory: string,
  relativePath: string,
): string => `${rootDirectory}/${relativePath}`;

const withoutTrailingSlash = (url: string): string => url.replace(/\/$/, "");

export const validationUrl = (siteUrl: string, code: string): string =>
  `${withoutTrailingSlash(siteUrl)}/validar-certificado.html?code=${
    encodeURIComponent(code)
  }`;

export const downloadUrl = (supabaseUrl: string, code: string): string =>
  `${
    withoutTrailingSlash(supabaseUrl)
  }/functions/v1/download-certificate?code=${encodeURIComponent(code)}`;
