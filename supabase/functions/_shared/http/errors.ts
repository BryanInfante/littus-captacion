import { DomainError, type DomainErrorCode } from "../domain/errors.ts";

const STATUS: Readonly<Record<DomainErrorCode, number>> = {
  INVALID_INPUT: 400,
  CHALLENGE_FAILED: 403,
  EVENT_NOT_FOUND: 404,
  ALREADY_REGISTERED: 409,
  REGISTRATION_CLOSED: 409,
  RATE_LIMITED: 429,
  INSPECTOR_PROFILE_REQUIRED: 400,
  INSPECTOR_PROFILE_UNEXPECTED: 400,
  INSPECTOR_PROFILE_IN_PROGRESS: 409,
  PHOTO_UPLOAD_FAILED: 502,
  PAYLOAD_TOO_LARGE: 413,
  REGISTRATION_NOT_FOUND: 404,
  MAIL_DELIVERY_FAILED: 502,
  NOT_REGISTERED: 403,
  CERTIFICATE_NOT_OFFERED: 409,
  REGISTRATION_NAME_INCOMPLETE: 409,
  CERTIFICATE_GENERATION_FAILED: 502,
  TEMPLATE_CONTENT_INCOMPLETE: 422,
  TEMPLATE_TEXT_OVERFLOW: 422,
  TEMPLATE_IMAGE_TOO_LARGE: 422,
  APPROVAL_REQUIRED: 403,
  TEMPLATE_ALREADY_EXISTS: 409,
  TEMPLATE_GENERATION_FAILED: 502,
};

export const errorResponse = (error: unknown, headers: Headers): Response => {
  if (error instanceof DomainError) {
    // Copy so the caller's CORS headers stay exactly as they were.
    const responseHeaders = new Headers(headers);
    if (error.retryAfterSeconds !== undefined) {
      responseHeaders.set("retry-after", String(error.retryAfterSeconds));
    }
    const body = error.fields === undefined
      ? { error: error.code }
      : { error: error.code, fields: error.fields };
    return Response.json(body, {
      status: STATUS[error.code],
      headers: responseHeaders,
    });
  }
  return Response.json({ error: "INTERNAL_ERROR" }, { status: 500, headers });
};
