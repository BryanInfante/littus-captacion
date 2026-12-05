export type DomainErrorCode =
  | "INVALID_INPUT"
  | "EVENT_NOT_FOUND"
  | "REGISTRATION_CLOSED"
  | "ALREADY_REGISTERED"
  | "CHALLENGE_FAILED"
  | "RATE_LIMITED"
  | "INSPECTOR_PROFILE_REQUIRED"
  | "INSPECTOR_PROFILE_UNEXPECTED"
  | "INSPECTOR_PROFILE_IN_PROGRESS"
  | "PHOTO_UPLOAD_FAILED"
  | "PAYLOAD_TOO_LARGE"
  | "REGISTRATION_NOT_FOUND"
  | "MAIL_DELIVERY_FAILED"
  | "NOT_REGISTERED"
  | "CERTIFICATE_NOT_OFFERED"
  | "REGISTRATION_NAME_INCOMPLETE"
  | "CERTIFICATE_GENERATION_FAILED"
  | "TEMPLATE_CONTENT_INCOMPLETE"
  | "TEMPLATE_TEXT_OVERFLOW"
  | "TEMPLATE_IMAGE_TOO_LARGE"
  | "APPROVAL_REQUIRED"
  | "TEMPLATE_ALREADY_EXISTS"
  | "TEMPLATE_GENERATION_FAILED";

// Errors that name the offending request or event fields, in the vocabulary
// of the operator API (for example `signers[1].name`).
export type FieldsErrorCode =
  | "TEMPLATE_CONTENT_INCOMPLETE"
  | "TEMPLATE_TEXT_OVERFLOW"
  | "TEMPLATE_IMAGE_TOO_LARGE"
  // Names the step that failed (for example `upload`), never its cause.
  | "TEMPLATE_GENERATION_FAILED";

export class DomainError extends Error {
  // Whole seconds until the exhausted limit resets; only RATE_LIMITED has one.
  readonly retryAfterSeconds: number | undefined;
  // Only the template errors carry the fields or step that caused them.
  readonly fields: readonly string[] | undefined;

  constructor(code: "RATE_LIMITED", retryAfterSeconds: number);
  constructor(code: FieldsErrorCode, fields: readonly string[]);
  constructor(
    code: Exclude<DomainErrorCode, "RATE_LIMITED" | FieldsErrorCode>,
  );
  constructor(
    readonly code: DomainErrorCode,
    detail?: number | readonly string[],
  ) {
    super(code);
    this.name = "DomainError";
    if (typeof detail === "number" && !Number.isFinite(detail)) {
      throw new RangeError("Retry delay must be a finite number of seconds");
    }
    // Retry-After needs a positive integer: round up so a client never retries
    // before the window has actually reset.
    this.retryAfterSeconds = typeof detail === "number"
      ? Math.max(1, Math.ceil(detail))
      : undefined;
    this.fields = typeof detail === "object"
      ? Object.freeze([...detail])
      : undefined;
  }
}
