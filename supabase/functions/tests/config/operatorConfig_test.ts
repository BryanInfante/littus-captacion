import { assertEquals, assertThrows } from "../dev_deps.ts";
import { parseOperatorConfig } from "../../_shared/config.ts";

const env = (): Record<string, string | undefined> => ({
  SUPABASE_URL: "https://project.example.invalid",
  SUPABASE_SERVICE_ROLE_KEY: "local-service-role-fixture",
  PUBLIC_SITE_URL: "https://site.example.invalid/",
  OPERATOR_SECRET: " operator-secret-fixture ",
  NEXTCLOUD_WEBDAV_URL: "https://cloud.example.invalid/remote.php/dav/files/u/",
  NEXTCLOUD_USERNAME: "fixture-user",
  NEXTCLOUD_APP_PASSWORD: "fixture-password",
  NEXTCLOUD_ROOT_DIR: "Littus Root/ECCIA",
});

Deno.test("operator config gathers the database, site, storage and secret settings", () => {
  assertEquals(parseOperatorConfig(env()), {
    supabaseUrl: "https://project.example.invalid",
    supabaseServiceRoleKey: "local-service-role-fixture",
    publicSiteUrl: "https://site.example.invalid",
    storage: {
      webdavUrl: "https://cloud.example.invalid/remote.php/dav/files/u",
      username: "fixture-user",
      appPassword: "fixture-password",
      rootDirectory: "Littus Root/ECCIA",
    },
    operatorSecret: "operator-secret-fixture",
  });
});

Deno.test("operator config needs no claim, mail or webhook secrets", () => {
  // None of TURNSTILE, REQUEST_LIMIT_HASH, RESEND or MAIL variables is set.
  parseOperatorConfig(env());
});

Deno.test("operator config keeps the secret keys JSON path with the legacy fallback", () => {
  const { SUPABASE_SERVICE_ROLE_KEY: _legacy, ...rest } = env();
  assertEquals(
    parseOperatorConfig({
      ...rest,
      SUPABASE_SECRET_KEYS: '{"default":"json-secret-fixture"}',
    }).supabaseServiceRoleKey,
    "json-secret-fixture",
  );
  assertEquals(
    parseOperatorConfig({
      ...env(),
      SUPABASE_SECRET_KEYS: '{"other":"x"}',
    }).supabaseServiceRoleKey,
    "local-service-role-fixture",
  );
});

Deno.test("operator config fails fast naming each missing variable", () => {
  for (
    const variable of [
      "SUPABASE_URL",
      "SUPABASE_SERVICE_ROLE_KEY",
      "PUBLIC_SITE_URL",
      "OPERATOR_SECRET",
      "NEXTCLOUD_WEBDAV_URL",
      "NEXTCLOUD_USERNAME",
      "NEXTCLOUD_APP_PASSWORD",
      "NEXTCLOUD_ROOT_DIR",
    ]
  ) {
    for (const value of [undefined, "", "   "]) {
      assertThrows(
        () => parseOperatorConfig({ ...env(), [variable]: value }),
        Error,
        variable,
      );
    }
  }
});

Deno.test("operator config rejects a public site that is not HTTPS or not an origin", () => {
  for (
    const value of [
      "http://site.example.invalid",
      "https://site.example.invalid/path",
      "not a url",
    ]
  ) {
    assertThrows(
      () => parseOperatorConfig({ ...env(), PUBLIC_SITE_URL: value }),
      Error,
      "PUBLIC_SITE_URL",
    );
  }
});

Deno.test("operator config errors never echo the secret", () => {
  const error = assertThrows(
    () => parseOperatorConfig({ ...env(), NEXTCLOUD_ROOT_DIR: "../x" }),
    Error,
  );
  assertEquals(error.message.includes("operator-secret-fixture"), false);
});
