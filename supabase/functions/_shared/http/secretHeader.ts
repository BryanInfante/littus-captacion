import { timingSafeEqual } from "../deps.ts";

export type SecretHeaderHandler = (
  request: Request,
) => Response | Promise<Response>;
export type SecretProvider = () => string;

const UTF8 = new TextEncoder();

const jsonResponse = (error: string, status: number): Response =>
  Response.json({ error }, { status });

// Guards a handler with a shared secret carried in one request header. The
// secret is resolved per request, so a missing setting answers 503 instead of
// stopping the boot. The comparison takes the same time for any wrong value of
// the right length, and a rejected request is never read.
export const withSecretHeader = (
  headerName: string,
  handler: SecretHeaderHandler,
  resolveSecret: SecretProvider,
): SecretHeaderHandler =>
(request) => {
  let expectedSecret: string;
  try {
    expectedSecret = resolveSecret();
  } catch {
    return jsonResponse("SERVICE_UNAVAILABLE", 503);
  }

  if (expectedSecret.trim() === "") {
    return jsonResponse("SERVICE_UNAVAILABLE", 503);
  }

  const suppliedSecret = request.headers.get(headerName);
  if (suppliedSecret === null || suppliedSecret.trim() === "") {
    return jsonResponse("UNAUTHORIZED", 401);
  }

  const expectedBytes = UTF8.encode(expectedSecret);
  const suppliedBytes = UTF8.encode(suppliedSecret);
  if (
    expectedBytes.byteLength !== suppliedBytes.byteLength ||
    !timingSafeEqual(expectedBytes, suppliedBytes)
  ) {
    return jsonResponse("UNAUTHORIZED", 401);
  }

  return handler(request);
};
