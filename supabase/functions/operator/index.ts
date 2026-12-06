import {
  generateCertificateTemplate,
  type GenerateCertificateTemplateDependencies,
} from "../_shared/application/generateCertificateTemplate.ts";
import {
  certificateTemplateResponse,
  OPERATOR_SECRET_HEADER,
  parseCertificateTemplateRequest,
} from "../_shared/http/certificateTemplate.ts";
import { errorResponse } from "../_shared/http/errors.ts";
import { withSecretHeader } from "../_shared/http/secretHeader.ts";
import { createLogger, type Logger } from "../_shared/log.ts";
import { loadOperatorConfig } from "../_shared/config.ts";

export type HandlerDependencies = GenerateCertificateTemplateDependencies & {
  // Resolved per request: a missing secret answers 503 instead of failing boot.
  readonly operatorSecret: () => string;
  readonly logger: Logger;
  readonly requestId: () => string;
};

export const createHandler = (
  dependencies: HandlerDependencies,
): (request: Request) => Promise<Response> => {
  const certificateTemplates = async (
    request: Request,
    headers: Headers,
  ): Promise<Response> => {
    const input = await parseCertificateTemplateRequest(request);
    const result = await generateCertificateTemplate(input, dependencies);
    return certificateTemplateResponse(result, input.eventCode, headers);
  };
  // Kong strips /functions/v1 before forwarding; unit callers may retain it.
  const routes = new Map([
    ["/functions/v1/operator/certificate-templates", certificateTemplates],
    ["/operator/certificate-templates", certificateTemplates],
  ]);
  const route = async (
    request: Request,
    headers: Headers,
  ): Promise<Response> => {
    const handler = routes.get(new URL(request.url).pathname);
    if (handler === undefined) {
      return Response.json({ error: "NOT_FOUND" }, { status: 404, headers });
    }
    if (request.method !== "POST") {
      headers.set("allow", "POST");
      return Response.json({ error: "METHOD_NOT_ALLOWED" }, {
        status: 405,
        headers,
      });
    }
    return await handler(request, headers);
  };
  return async (request) => {
    const requestId = dependencies.requestId();
    // Operator-only: no CORS headers, a browser page never calls this.
    const headers = new Headers({ "x-request-id": requestId });
    let response: Response;
    try {
      // The secret is checked before anything else, the route included.
      response = await withSecretHeader(
        OPERATOR_SECRET_HEADER,
        (guarded) => route(guarded, headers),
        dependencies.operatorSecret,
      )(request);
    } catch (error) {
      response = errorResponse(error, headers);
    }
    response.headers.set("x-request-id", requestId);
    // Only status and method are logged: event codes, phrases and names never
    // reach the log.
    dependencies.logger.log(requestId, {
      event: response.status >= 400 ? "request.failed" : "request.completed",
      status: response.status,
      method: request.method,
    });
    return response;
  };
};

if (import.meta.main) {
  const config = loadOperatorConfig({ allowMissingOperatorSecret: true });
  const logger = createLogger();
  if (config.operatorSecret === "") {
    const requestOnlyUnavailable = withSecretHeader(
      OPERATOR_SECRET_HEADER,
      () => Response.json({ error: "NOT_FOUND" }, { status: 404 }),
      () => config.operatorSecret,
    );
    Deno.serve(async (request) => {
      const requestId = crypto.randomUUID();
      const response = await requestOnlyUnavailable(request);
      response.headers.set("x-request-id", requestId);
      logger.log(requestId, {
        event: "request.failed",
        status: response.status,
        method: request.method,
      });
      return response;
    });
  } else {
    const supabase = {
      url: config.supabaseUrl,
      serviceRoleKey: config.supabaseServiceRoleKey,
    };
    const { createSupabaseCertificateTemplateSources } = await import(
      "../_shared/adapters/supabase/certificateTemplateSources.ts"
    );
    const { createSupabaseCertificates } = await import(
      "../_shared/adapters/supabase/certificates.ts"
    );
    const { createNextcloudFileStorage } = await import(
      "../_shared/adapters/nextcloud/fileStorage.ts"
    );
    const { createCertificateTemplateBuilder } = await import(
      "../_shared/adapters/pdf/certificateTemplateBuilder.ts"
    );
    const { createCertificateRenderer } = await import(
      "../_shared/adapters/pdf/certificateRenderer.ts"
    );
    const logoResponse = await fetch(
      new URL("/brand/assets/logo-certificate.png", config.publicSiteUrl),
    );
    if (!logoResponse.ok) {
      throw new Error(`Certificate logo fetch failed (${logoResponse.status})`);
    }
    const files = createNextcloudFileStorage(config.storage);
    Deno.serve(createHandler({
      sources: createSupabaseCertificateTemplateSources(supabase),
      files,
      certificates: createSupabaseCertificates(supabase),
      builder: createCertificateTemplateBuilder({
        logoBytes: new Uint8Array(await logoResponse.arrayBuffer()),
      }),
      renderer: createCertificateRenderer(),
      siteUrl: config.publicSiteUrl,
      operatorSecret: () => config.operatorSecret,
      logger,
      requestId: () => crypto.randomUUID(),
    }));
  }
}
