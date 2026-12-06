import { assertEquals } from "../dev_deps.ts";

const operatorSource = await Deno.readTextFile(
  new URL("../../operator/index.ts", import.meta.url),
);

Deno.test("operator runtime keeps PDF adapters behind the main-only lazy wiring", () => {
  const mainBlock = operatorSource.indexOf("if (import.meta.main)");
  assertEquals(mainBlock >= 0, true);
  const wiring = operatorSource.slice(mainBlock);
  for (
    const modulePath of [
      "supabase/certificateTemplateSources.ts",
      "supabase/certificates.ts",
      "nextcloud/fileStorage.ts",
      "pdf/certificateTemplateBuilder.ts",
      "pdf/certificateRenderer.ts",
    ]
  ) {
    assertEquals(
      wiring.includes(`../_shared/adapters/${modulePath}`) &&
        wiring.includes("await import("),
      true,
    );
  }
  assertEquals(
    operatorSource.includes('from "../_shared/adapters/pdf/'),
    false,
  );
});

Deno.test("the certificate asset is a print-sized derivative with bounded dimensions", async () => {
  const bytes = await Deno.readFile(
    new URL(
      "../../../../public/brand/assets/logo-certificate.png",
      import.meta.url,
    ),
  );
  assertEquals(
    [...bytes.subarray(0, 8)],
    [137, 80, 78, 71, 13, 10, 26, 10],
  );
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  assertEquals(width, 354);
  assertEquals(height, 354);
  assertEquals(width <= 80 * 300 / 25.4, true);
  assertEquals(height <= 30 * 300 / 25.4, true);
});
