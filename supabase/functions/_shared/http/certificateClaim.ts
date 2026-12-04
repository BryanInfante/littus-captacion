import type { ClaimPublicCertificateInput } from "../application/claimPublicCertificate.ts";
import { parseCertificateName } from "../domain/certificate.ts";
import { Email } from "../domain/email.ts";
import { DomainError } from "../domain/errors.ts";
import { parseEventCode } from "../domain/registration.ts";
import { extractClientIp } from "../domain/requestLimits.ts";
import { isRecord, parseChallengeToken, readBoundedBody } from "./body.ts";

// Four short text fields: anything larger is not a legitimate claim.
const MAX_REQUEST_BYTES = 8 * 1024;

// Parse once at the boundary: inner layers receive domain values only.
export const parseCertificateClaimRequest = async (
  request: Request,
): Promise<ClaimPublicCertificateInput> => {
  const mediaType = request.headers.get("content-type")?.split(";", 1)[0].trim()
    .toLowerCase();
  if (mediaType !== "application/json") throw new DomainError("INVALID_INPUT");
  const bytes = await readBoundedBody(request, MAX_REQUEST_BYTES);
  let body: unknown;
  try {
    body = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new DomainError("INVALID_INPUT");
  }
  if (!isRecord(body) || typeof body.correo !== "string") {
    throw new DomainError("INVALID_INPUT");
  }
  return {
    eventCode: parseEventCode(body.event_code),
    name: parseCertificateName(body.nombre_completo),
    email: Email.parse(body.correo),
    challengeToken: parseChallengeToken(body.challenge_token),
    remoteIp: extractClientIp(request.headers.get("x-forwarded-for")),
  };
};

// The frozen response body of POST /certificates/claims.
export const certificateClaimBody = (outcome: {
  readonly status: string;
  readonly code: string;
  readonly validationUrl: string;
  readonly certificateUrl: string | null;
}) => ({
  status: outcome.status,
  codigo_certificado: outcome.code,
  validation_url: outcome.validationUrl,
  certificate_url: outcome.certificateUrl,
});
