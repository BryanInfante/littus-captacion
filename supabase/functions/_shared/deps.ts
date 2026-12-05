export { createClient } from "npm:@supabase/supabase-js@2.117.2";
export { timingSafeEqual } from "node:crypto";

// PDF and QR rendering. Loaded on demand with `import()` so only the
// certificates group evaluates these packages: public-api and db-events never
// pay their boot cost.
// deps.ts is the one file allowed to name versions, so the inline-specifier
// lint rule is waived on exactly these lines.
// deno-lint-ignore no-import-prefix
export const loadPdfLib = () => import("npm:pdf-lib@1.17.1");
export const loadFontkit = async () =>
  // deno-lint-ignore no-import-prefix
  (await import("npm:@pdf-lib/fontkit@1.1.1")).default;
export const loadQrCode = async () =>
  // deno-lint-ignore no-import-prefix
  (await import("npm:qrcode@1.5.4")).default;
