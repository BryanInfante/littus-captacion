import { assertEquals, assertRejects } from "../dev_deps.ts";
import { loadPdfLib } from "../../_shared/deps.ts";
import {
  buildLayout,
  htmlMm,
  nameFontSize,
  qrPlacement,
} from "../../_shared/adapters/pdf/layout.ts";
import { createCertificateRenderer } from "../../_shared/adapters/pdf/certificateRenderer.ts";

const MM = 72 / 25.4;

Deno.test("layout keeps the geometry of the certificate design in millimeters", () => {
  assertEquals(htmlMm(10), 10 * MM);
  const layout = buildLayout();
  assertEquals(layout, {
    pageWidth: 842,
    pageHeight: 595,
    topRuleHeight: 3 * MM,
    contentX: 22 * MM,
    contentTop: 12 * MM,
    contentBottom: 14 * MM,
    logoHeight: 30 * MM,
    logoShiftY: 12,
    qrCardSize: 43 * MM,
    qrCardPadding: 3 * MM,
    qrImageSize: 31 * MM,
    qrCaptionBottomPadding: 3 * MM,
    mainTop: 184 - 12.5 * MM,
    signatureSpaceHeight: 18 * MM,
    signatureLineWidth: 72 * MM,
    cornerSize: 130 * MM,
  });
});

Deno.test("the QR sits in the top-right card, centered, with the code caption 52 points below it", () => {
  const layout = buildLayout();
  const placement = qrPlacement(layout);
  const cardX = 842 - 22 * MM - 43 * MM;
  const cardY = 595 - 12 * MM - 10 * MM - 43 * MM;
  assertEquals(placement.x, cardX + (43 * MM - 31 * MM) / 2);
  assertEquals(placement.y, cardY + 43 * MM - 3 * MM - 31 * MM);
  assertEquals(placement.centerX, cardX + 43 * MM / 2);
  assertEquals(placement.size, 31 * MM);
  assertEquals(placement.captionY, placement.y - 52);
});

Deno.test("long names shrink so they stay on the certificate", () => {
  assertEquals(nameFontSize(5), 27);
  assertEquals(nameFontSize(26), 27);
  assertEquals(nameFontSize(27), 25);
  assertEquals(nameFontSize(34), 25);
  assertEquals(nameFontSize(35), 22);
  assertEquals(nameFontSize(160), 22);
});

const blankTemplate = async (): Promise<Uint8Array> => {
  const { PDFDocument } = await loadPdfLib();
  const pdf = await PDFDocument.create();
  pdf.addPage([842, 595]);
  return await pdf.save();
};

const NAME = "Ana María Pérez";
const CODE = "ECCIA-UT1-0A1B2C3D";
const VALIDATION_URL =
  `https://site.example.invalid/validar-certificado.html?code=${CODE}`;

Deno.test("the renderer stamps name, QR and code onto the template's single page", async () => {
  let fontLoads = 0;
  const renderer = createCertificateRenderer({
    // Standard fonts keep the unit test offline; production embeds the static
    // Space Grotesk instance from the font CDN.
    titleFont: async (pdf, lib) => {
      fontLoads += 1;
      return await pdf.embedFont(lib.StandardFonts.HelveticaBold);
    },
  });
  const template = await blankTemplate();
  const bytes = await renderer.render({
    templateBytes: template,
    name: NAME,
    code: CODE,
    validationUrl: VALIDATION_URL,
  });

  assertEquals(new TextDecoder().decode(bytes.slice(0, 5)), "%PDF-");
  assertEquals(bytes.length > template.length, true);
  assertEquals(fontLoads, 1);

  const { PDFDocument, PDFName, PDFRawStream, PDFArray, decodePDFRawStream } =
    await loadPdfLib();
  const stamped = await PDFDocument.load(bytes);
  assertEquals(stamped.getPageCount(), 1);
  assertEquals(stamped.getPage(0).getSize(), { width: 842, height: 595 });

  // The QR is the only image drawn.
  const images = stamped.context.enumerateIndirectObjects().filter((
    [, object],
  ) =>
    object instanceof PDFRawStream &&
    object.dict.get(PDFName.of("Subtype")) === PDFName.of("Image")
  );
  assertEquals(images.length, 1);

  const contents = stamped.getPage(0).node.Contents();
  const streams = contents instanceof PDFArray
    ? contents.asArray().map((ref) => stamped.context.lookup(ref))
    : [contents];
  const operators = streams.map((stream) =>
    stream instanceof PDFRawStream
      ? new TextDecoder().decode(decodePDFRawStream(stream).decode())
      : ""
  ).join("\n");
  // Name at 27 pt, then the 5.6 pt code caption, in drawing order.
  assertEquals(operators.includes("27 Tf"), true);
  assertEquals(operators.includes("5.6 Tf"), true);
  assertEquals(operators.match(/ Tj/g)?.length, 2);
});

Deno.test("a template that is not a PDF fails the render instead of producing a certificate", async () => {
  const renderer = createCertificateRenderer({
    titleFont: (pdf, lib) => pdf.embedFont(lib.StandardFonts.HelveticaBold),
  });
  await assertRejects(() =>
    renderer.render({
      templateBytes: new TextEncoder().encode("not a pdf"),
      name: NAME,
      code: CODE,
      validationUrl: VALIDATION_URL,
    })
  );
});

Deno.test("the default title font is the static Space Grotesk instance, downloaded once and retried after a failure", async () => {
  const requested: string[] = [];
  const renderer = createCertificateRenderer({
    fetch: (input) => {
      requested.push(String(input));
      return Promise.resolve(new Response(null, { status: 503 }));
    },
  });
  const request = async () =>
    await renderer.render({
      templateBytes: await blankTemplate(),
      name: NAME,
      code: CODE,
      validationUrl: VALIDATION_URL,
    });
  await assertRejects(request, Error, "Font fetch failed (503)");
  await assertRejects(request, Error, "Font fetch failed (503)");
  assertEquals(requested.length, 2);
  for (const url of requested) {
    assertEquals(
      url.startsWith("https://fonts.gstatic.com/s/spacegrotesk/"),
      true,
    );
    assertEquals(url.endsWith(".ttf"), true);
  }
});
