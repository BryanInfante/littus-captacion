import { assertEquals, assertThrows } from "../dev_deps.ts";
import { parseCertificatesConfig } from "../../_shared/config.ts";

const env = (): Record<string, string | undefined> => ({
  SUPABASE_URL: "https://project.example.invalid",
  SUPABASE_SERVICE_ROLE_KEY: "local-service-role-fixture",
  PUBLIC_SITE_URL: "https://site.example.invalid/",
  TURNSTILE_SECRET_KEY: "turnstile-fixture",
  REQUEST_LIMIT_HASH_SECRET: "hash-fixture-secret",
  RESEND_API_KEY: "re_fixture",
  MAIL_FROM: "Sender <sender@example.invalid>",
  MAIL_REPLY_TO: "reply@example.invalid",
  NEXTCLOUD_WEBDAV_URL: "https://cloud.example.invalid/remote.php/dav/files/u/",
  NEXTCLOUD_USERNAME: "fixture-user",
  NEXTCLOUD_APP_PASSWORD: "fixture-password",
  NEXTCLOUD_ROOT_DIR: "Littus Root/ECCIA",
});

Deno.test("certificates config gathers the claim, mail and storage settings", () => {
  assertEquals(parseCertificatesConfig(env()), {
    supabaseUrl: "https://project.example.invalid",
    supabaseServiceRoleKey: "local-service-role-fixture",
    publicSiteUrl: "https://site.example.invalid",
    turnstileSecretKey: "turnstile-fixture",
    requestLimitHashSecret: "hash-fixture-secret",
    resendApiKey: "re_fixture",
    mailFrom: "Sender <sender@example.invalid>",
    mailReplyTo: "reply@example.invalid",
    storage: {
      webdavUrl: "https://cloud.example.invalid/remote.php/dav/files/u",
      username: "fixture-user",
      appPassword: "fixture-password",
      rootDirectory: "Littus Root/ECCIA",
    },
  });
});

Deno.test("certificates config keeps the secret keys JSON path with the legacy fallback", () => {
  const { SUPABASE_SERVICE_ROLE_KEY: _legacy, ...rest } = env();
  assertEquals(
    parseCertificatesConfig({
      ...rest,
      SUPABASE_SECRET_KEYS: '{"default":"json-secret-fixture"}',
    }).supabaseServiceRoleKey,
    "json-secret-fixture",
  );
  assertEquals(
    parseCertificatesConfig({
      ...env(),
      SUPABASE_SECRET_KEYS: '{"other":"x"}',
    }).supabaseServiceRoleKey,
    "local-service-role-fixture",
  );
});

Deno.test("certificates config fails fast naming each missing variable", () => {
  for (
    const variable of [
      "SUPABASE_URL",
      "SUPABASE_SERVICE_ROLE_KEY",
      "PUBLIC_SITE_URL",
      "TURNSTILE_SECRET_KEY",
      "REQUEST_LIMIT_HASH_SECRET",
      "RESEND_API_KEY",
      "MAIL_FROM",
      "MAIL_REPLY_TO",
      "NEXTCLOUD_WEBDAV_URL",
      "NEXTCLOUD_USERNAME",
      "NEXTCLOUD_APP_PASSWORD",
      "NEXTCLOUD_ROOT_DIR",
    ]
  ) {
    for (const value of [undefined, "", "   "]) {
      assertThrows(
        () => parseCertificatesConfig({ ...env(), [variable]: value }),
        Error,
        variable,
      );
    }
  }
});

Deno.test("certificates config rejects an unsafe storage root and a public site that is not HTTPS", () => {
  assertThrows(
    () =>
      parseCertificatesConfig({ ...env(), NEXTCLOUD_ROOT_DIR: "../outside" }),
    Error,
    "NEXTCLOUD_ROOT_DIR",
  );
  assertThrows(
    () =>
      parseCertificatesConfig({
        ...env(),
        PUBLIC_SITE_URL: "http://site.example.invalid",
      }),
    Error,
    "PUBLIC_SITE_URL",
  );
});
