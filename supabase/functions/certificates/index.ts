import {
  claimPublicCertificate,
  type PublicCertificateClaimPorts,
} from "../_shared/application/claimPublicCertificate.ts";
import { TurnstileHumanChallenge } from "../_shared/adapters/turnstile/humanChallenge.ts";
import { loadCertificatesConfig } from "../_shared/config.ts";
import { corsHeaders } from "../_shared/http/cors.ts";
import {
  certificateClaimBody,
  parseCertificateClaimRequest,
} from "../_shared/http/certificateClaim.ts";
import { errorResponse } from "../_shared/http/errors.ts";
import { createLogger, type Logger } from "../_shared/log.ts";

export type HandlerDependencies = PublicCertificateClaimPorts & {
  readonly now: () => Date;
  readonly publicSiteUrl: string;
  readonly logger: Logger;
  readonly requestId: () => string;
};

export const createHandler = (
  dependencies: HandlerDependencies,
): (request: Request) => Promise<Response> => {
  const claim = async (
    request: Request,
    headers: Headers,
  ): Promise<Response> => {
    const input = await parseCertificateClaimRequest(request);
    // The only claim path: challenge and limits are never optional.
    const outcome = await claimPublicCertificate(
      input,
      dependencies,
      dependencies.now(),
    );
    return Response.json(certificateClaimBody(outcome), { headers });
  };
  // Kong strips /functions/v1 before forwarding; unit callers may retain it.
  const routes = new Map([
    ["/functions/v1/certificates/claims", claim],
    ["/certificates/claims", claim],
  ]);
  return async (request) => {
    const requestId = dependencies.requestId();
    const headers = corsHeaders(request, dependencies.publicSiteUrl);
    headers.set("x-request-id", requestId);
    const route = routes.get(new URL(request.url).pathname);
    let response: Response;
    try {
      if (route === undefined) {
        response = Response.json({ error: "NOT_FOUND" }, {
          status: 404,
          headers,
        });
      } else if (request.method === "OPTIONS") {
        response = new Response(null, { status: 204, headers });
      } else if (request.method !== "POST") {
        headers.set("allow", "POST, OPTIONS");
        response = Response.json({ error: "METHOD_NOT_ALLOWED" }, {
          status: 405,
          headers,
        });
      } else {
        response = await route(request, headers);
      }
    } catch (error) {
      response = errorResponse(error, headers);
    }
    // Only status and method are logged: names, addresses and codes are
    // personal data and never reach the log.
    dependencies.logger.log(requestId, {
      event: response.status >= 400 ? "request.failed" : "request.completed",
      status: response.status,
      method: request.method,
    });
    return response;
  };
};

if (import.meta.main) {
  const config = loadCertificatesConfig();
  const logger = createLogger();
  const { createSupabasePorts } = await import(
    "../_shared/adapters/supabase/registrationPorts.ts"
  );
  const { createSupabaseCertificates } = await import(
    "../_shared/adapters/supabase/certificates.ts"
  );
  const { createSupabaseRequestLimits } = await import(
    "../_shared/adapters/supabase/requestLimits.ts"
  );
  const { createNextcloudFileStorage } = await import(
    "../_shared/adapters/nextcloud/fileStorage.ts"
  );
  const { createResendMailer } = await import(
    "../_shared/adapters/resend/mailer.ts"
  );
  // The renderer loads pdf-lib, fontkit and qrcode with dynamic imports, so
  // booting this group does not evaluate them until the first claim renders.
  const { createCertificateRenderer } = await import(
    "../_shared/adapters/pdf/certificateRenderer.ts"
  );
  const supabase = {
    url: config.supabaseUrl,
    serviceRoleKey: config.supabaseServiceRoleKey,
  };
  Deno.serve(createHandler({
    ...createSupabasePorts(supabase),
    certificates: createSupabaseCertificates(supabase),
    files: createNextcloudFileStorage(config.storage),
    renderer: createCertificateRenderer(),
    mailer: createResendMailer({
      apiKey: config.resendApiKey,
      from: config.mailFrom,
      replyTo: config.mailReplyTo,
      fetch: (input, init) => fetch(input, init),
    }),
    humanChallenge: new TurnstileHumanChallenge({
      secretKey: config.turnstileSecretKey,
      fetch: (input, init) => fetch(input, init),
      logger,
    }),
    requestLimits: createSupabaseRequestLimits({
      ...supabase,
      hashSecret: config.requestLimitHashSecret,
    }),
    randomBytes: (length) => crypto.getRandomValues(new Uint8Array(length)),
    siteUrl: config.publicSiteUrl,
    supabaseUrl: config.supabaseUrl,
    storageRoot: config.storage.rootDirectory,
    now: () => new Date(),
    publicSiteUrl: config.publicSiteUrl,
    requestId: () => crypto.randomUUID(),
    logger,
  }));
}
