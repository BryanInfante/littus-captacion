import { assertEquals } from "../dev_deps.ts";
import { renderCertificateDelivery } from "../../_shared/email/certificateDelivery.ts";
import {
  scanAContent,
  SITE_URL,
  ut2Content,
} from "../fixtures/eventContent.ts";

const SNAPSHOTS = new URL("./snapshots/", import.meta.url);
const CODE = "ECCIA-UT1-0A1B2C3D";
const VALIDATION_URL = `${SITE_URL}/validar-certificado.html?code=${CODE}`;
const CERTIFICATE_URL =
  `https://project.example.invalid/functions/v1/download-certificate?code=${CODE}`;

const render = (content = scanAContent, recipientName = "Ana María Pérez") =>
  renderCertificateDelivery({
    content,
    recipientName,
    siteUrl: SITE_URL,
    code: CODE,
    validationUrl: VALIDATION_URL,
    certificateUrl: CERTIFICATE_URL,
  });

// Goldens are reviewed files: update them deliberately, never in the test.
const assertSnapshot = async (name: string, actual: string) => {
  const expected = (await Deno.readTextFile(new URL(name, SNAPSHOTS)))
    .replaceAll("\r\n", "\n");
  assertEquals(actual, expected);
};

Deno.test("snapshot: Scan A certificate delivery", async () => {
  const { subject, html } = render(scanAContent);
  assertEquals(
    subject,
    "¡Gracias por participar! Tu certificado ECCIA está listo",
  );
  await assertSnapshot("certificate-scan-a.snap", html);
});

Deno.test("snapshot: UT2 course certificate delivery", async () => {
  await assertSnapshot("certificate-ut2.snap", render(ut2Content).html);
});

Deno.test("title, duration and date come from the event row and the links from the claim", () => {
  const { html } = render(scanAContent);
  for (
    const expected of [
      "Domina la lectura del Scan A",
      "<strong>Duración:</strong> 2h",
      "<strong>Fecha:</strong> 03 de julio de 2026",
      `<strong>Código:</strong> ${CODE}`,
      `href="${CERTIFICATE_URL}"`,
      `href="${VALIDATION_URL.replace("&", "&amp;")}"`,
      `${SITE_URL}/brand/assets/logo-dark.png`,
      "a nombre de <strong>Ana María Pérez</strong>",
    ]
  ) assertEquals(html.includes(expected), true, expected);
  assertEquals(html.includes("Seminario de Ultrasonido"), false);
});

Deno.test("a certificate without a stored PDF is delivered with its validation link only", () => {
  const { html } = renderCertificateDelivery({
    content: scanAContent,
    recipientName: "Ana María Pérez",
    siteUrl: SITE_URL,
    code: CODE,
    validationUrl: VALIDATION_URL,
    certificateUrl: null,
  });
  assertEquals(html.includes("download-certificate"), false);
  assertEquals(html.includes("Descargar certificado"), false);
  assertEquals(html.includes(`href="${VALIDATION_URL}"`), true);
  assertEquals(html.includes("Validar certificado"), true);
});

Deno.test("rows without a duration or date omit those lines", () => {
  const { html } = render({
    ...ut2Content,
    durationText: null,
    dateText: null,
  });
  assertEquals(html.includes("Duración"), false);
  assertEquals(html.includes("Fecha:"), false);
  assertEquals(html.includes(`<strong>Código:</strong> ${CODE}`), true);
});

Deno.test("the person's name and the event text are HTML-escaped", () => {
  const { html } = render(
    { ...ut2Content, title: "<b>Curso</b> & más" },
    '<img src=x onerror="alert(1)"> Ana',
  );
  assertEquals(html.includes("<img src=x"), false);
  assertEquals(html.includes("&lt;img"), true);
  assertEquals(html.includes("<b>Curso</b>"), false);
  assertEquals(html.includes("&lt;b&gt;Curso&lt;/b&gt; &amp; más"), true);
});

Deno.test("a certificate delivery is operational and never carries promotional markers", () => {
  const { html } = render();
  for (
    const marker of [
      "RESEND_UNSUBSCRIBE_URL",
      "descuento",
      "aceptaste comunicaciones",
      "marketing_consent",
    ]
  ) assertEquals(html.includes(marker), false, marker);
});

Deno.test("a blank name falls back to a generic greeting", () => {
  assertEquals(
    render(scanAContent, "   ").html.includes(
      "Gracias por acompañarnos, profesional",
    ),
    true,
  );
});
