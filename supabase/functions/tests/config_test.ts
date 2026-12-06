import { assertEquals, assertThrows } from "./dev_deps.ts";
import { parseOperatorConfig } from "../_shared/config.ts";

const complete = (): Record<string, string | undefined> => ({
  SUPABASE_URL: "https://project.example.invalid",
  SUPABASE_SERVICE_ROLE_KEY: "local-role-key",
  PUBLIC_SITE_URL: "https://site.example.invalid",
  NEXTCLOUD_WEBDAV_URL: "https://cloud.example.invalid/dav",
  NEXTCLOUD_USERNAME: "fixture-user",
  NEXTCLOUD_APP_PASSWORD: "fixture-password",
  NEXTCLOUD_ROOT_DIR: "ECCIA",
});

Deno.test("operator runtime may defer only its request-boundary secret", () => {
  const config = parseOperatorConfig(complete(), {
    allowMissingOperatorSecret: true,
  });
  assertEquals(config.operatorSecret, "");
  assertThrows(() => parseOperatorConfig(complete()), Error, "OPERATOR_SECRET");
});

Deno.test("operator runtime still requires all non-secret settings", () => {
  for (
    const variable of [
      "SUPABASE_URL",
      "SUPABASE_SERVICE_ROLE_KEY",
      "PUBLIC_SITE_URL",
      "NEXTCLOUD_WEBDAV_URL",
      "NEXTCLOUD_USERNAME",
      "NEXTCLOUD_APP_PASSWORD",
      "NEXTCLOUD_ROOT_DIR",
    ]
  ) {
    const env = complete();
    delete env[variable];
    assertThrows(
      () => parseOperatorConfig(env, { allowMissingOperatorSecret: true }),
      Error,
      variable,
    );
  }
});
