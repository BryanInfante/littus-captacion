import type {
  GenerateCertificateTemplateInput,
  GenerateCertificateTemplateResult,
} from "../application/generateCertificateTemplate.ts";
import { DomainError } from "../domain/errors.ts";
import { parseEventCode } from "../domain/registration.ts";
import { isRecord, readBoundedBody } from "./body.ts";

// Four short fields: anything larger is not a legitimate operator request.
const MAX_REQUEST_BYTES = 4 * 1024;

export const OPERATOR_SECRET_HEADER = "x-eccia-operator-secret";

// Parse once at the boundary: the use case receives its input type only.
export const parseCertificateTemplateRequest = async (
  request: Request,
): Promise<GenerateCertificateTemplateInput> => {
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
  if (!isRecord(body)) throw new DomainError("INVALID_INPUT");
  const eventCode = parseEventCode(body.event_code);
  const mode = body.mode === undefined ? "preview" : body.mode;
  if (
    body.replace !== undefined && typeof body.replace !== "boolean"
  ) {
    throw new DomainError("INVALID_INPUT");
  }
  if (mode === "preview") return { eventCode, mode };
  if (mode !== "publish" || typeof body.approval_phrase !== "string") {
    throw new DomainError("INVALID_INPUT");
  }
  return {
    eventCode,
    mode,
    // Compared exactly by the use case: no trimming here.
    approvalPhrase: body.approval_phrase,
    replace: body.replace === true,
  };
};

export const certificateTemplateResponse = (
  result: GenerateCertificateTemplateResult,
  eventCode: string,
  headers: Headers,
): Response => {
  if (result.kind === "published") {
    return Response.json({
      status: "published",
      event_code: eventCode,
      replaced: result.replaced,
      issued_certificates: result.issuedCertificates,
    }, { headers });
  }
  const previewHeaders = new Headers(headers);
  previewHeaders.set("content-type", "application/pdf");
  previewHeaders.set("x-template-exists", String(result.templateExists));
  previewHeaders.set(
    "x-issued-certificates",
    String(result.issuedCertificates),
  );
  previewHeaders.set("x-approval-phrase", result.approvalPhrase);
  return new Response(new Uint8Array(result.pdf), { headers: previewHeaders });
};
