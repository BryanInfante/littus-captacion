import { DomainError } from "./errors.ts";

export type TemplateSignerSource = {
  readonly name: string;
  readonly role: string;
  // Path relative to the storage root: `firmas/<file>.png`.
  readonly signaturePath: string;
};

// What the event row holds, untrusted: any text may be missing or too long.
export type CertificateTemplateSource = {
  readonly eventCode: string;
  readonly titleLine1: string | null;
  readonly titleLine2: string | null;
  readonly description: string | null;
  readonly durationText: string | null;
  readonly dateText: string | null;
  // Ordered as they print, left to right.
  readonly signers: readonly TemplateSignerSource[];
};

export type TemplateSigner = TemplateSignerSource;

// The validated content the builder lays out.
export type CertificateTemplateContent = {
  readonly eventCode: string;
  readonly titleLine1: string;
  readonly titleLine2: string | null;
  readonly description: string;
  readonly durationText: string;
  readonly dateText: string;
  readonly signers: readonly TemplateSigner[];
};

const TITLE_MAX = 40;
const DESCRIPTION_MAX = 220;
const DURATION_MAX = 20;
const DATE_MAX = 40;
const SIGNER_TEXT_MAX = 60;
const MIN_SIGNERS = 1;
const MAX_SIGNERS = 2;
const SIGNATURE_PATH = /^firmas\/[A-Za-z0-9_-]+\.png$/;

// Trimmed text of 1 to `max` characters (code points, like the database), or
// null when it is missing, blank or too long.
const boundedText = (value: string | null, max: number): string | null => {
  if (value === null) return null;
  const text = value.trim();
  const length = [...text].length;
  return length >= 1 && length <= max ? text : null;
};

export const parseCertificateTemplateContent = (
  source: CertificateTemplateSource,
): CertificateTemplateContent => {
  const invalid: string[] = [];

  const titleLine1 = boundedText(source.titleLine1, TITLE_MAX);
  if (titleLine1 === null) invalid.push("title_line_1");

  const titleLine2 = source.titleLine2 === null
    ? null
    : boundedText(source.titleLine2, TITLE_MAX);
  if (source.titleLine2 !== null && titleLine2 === null) {
    invalid.push("title_line_2");
  }

  const description = boundedText(source.description, DESCRIPTION_MAX);
  if (description === null) invalid.push("description");
  const durationText = boundedText(source.durationText, DURATION_MAX);
  if (durationText === null) invalid.push("duration");
  const dateText = boundedText(source.dateText, DATE_MAX);
  if (dateText === null) invalid.push("date");

  if (
    source.signers.length < MIN_SIGNERS || source.signers.length > MAX_SIGNERS
  ) {
    invalid.push("signers");
  }
  const signers: TemplateSigner[] = [];
  source.signers.forEach((signer, index) => {
    const prefix = `signers[${index + 1}]`;
    const name = boundedText(signer.name, SIGNER_TEXT_MAX);
    const role = boundedText(signer.role, SIGNER_TEXT_MAX);
    const signaturePath = signer.signaturePath.trim();
    if (name === null) invalid.push(`${prefix}.name`);
    if (role === null) invalid.push(`${prefix}.role`);
    if (!SIGNATURE_PATH.test(signaturePath)) {
      invalid.push(`${prefix}.signature_path`);
    }
    if (name !== null && role !== null) {
      signers.push({ name, role, signaturePath });
    }
  });

  if (
    invalid.length > 0 || titleLine1 === null || description === null ||
    durationText === null || dateText === null
  ) {
    throw new DomainError("TEMPLATE_CONTENT_INCOMPLETE", invalid);
  }
  return {
    eventCode: source.eventCode,
    titleLine1,
    titleLine2,
    description,
    durationText,
    dateText,
    signers,
  };
};
