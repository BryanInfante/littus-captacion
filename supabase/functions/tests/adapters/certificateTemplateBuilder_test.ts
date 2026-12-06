import { assertEquals, assertRejects } from "../dev_deps.ts";
import { loadPdfLib } from "../../_shared/deps.ts";
import { DomainError } from "../../_shared/domain/errors.ts";
import { createCertificateRenderer } from "../../_shared/adapters/pdf/certificateRenderer.ts";
import {
  type CertificateTemplateFontProvider,
  createCertificateTemplateBuilder,
} from "../../_shared/adapters/pdf/certificateTemplateBuilder.ts";
import { parseCertificateTemplateContent } from "../../_shared/domain/certificateTemplate.ts";
import { templateSource } from "../fixtures/certificateTemplate.ts";

const png = (width: number, height: number): Uint8Array => {
  const data = new Uint8Array(24);
  data.set([137, 80, 78, 71, 13, 10, 26, 10]);
  data.set([73, 72, 68, 82], 12);
  new DataView(data.buffer).setUint32(16, width);
  new DataView(data.buffer).setUint32(20, height);
  return data;
};

const onePixelPng = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGBgAAAABQABpfZFQAAAAABJRU5ErkJggg==",
  ),
  (character) => character.charCodeAt(0),
);
const content = parseCertificateTemplateContent(templateSource());
const fonts: CertificateTemplateFontProvider = async (pdf, lib) => ({
  spaceGrotesk: await pdf.embedFont(lib.StandardFonts.HelveticaBold),
  interRegular: await pdf.embedFont(lib.StandardFonts.Helvetica),
  interSemiBold: await pdf.embedFont(lib.StandardFonts.HelveticaBold),
});

Deno.test("builds a real one-page template that the certificate renderer stamps", async () => {
  const builder = createCertificateTemplateBuilder({
    logoBytes: onePixelPng,
    fontProvider: fonts,
  });
  const bytes = await builder.build({
    content,
    signatures: [onePixelPng, onePixelPng],
  });
  const { PDFDocument } = await loadPdfLib();
  const pdf = await PDFDocument.load(bytes);
  assertEquals(pdf.getPageCount(), 1);
  assertEquals(pdf.getPage(0).getSize(), { width: 842, height: 595 });

  const renderer = createCertificateRenderer({
    titleFont: (document, lib) =>
      document.embedFont(lib.StandardFonts.HelveticaBold),
  });
  const stamped = await renderer.render({
    templateBytes: bytes,
    name: "Nombre Apellido de Ejemplo",
    code: "MUESTRA",
    validationUrl: "https://site.example.invalid/validar?code=MUESTRA",
  });
  const roundTrip = await PDFDocument.load(stamped);
  assertEquals(roundTrip.getPageCount(), 1);
  assertEquals(roundTrip.getPage(0).getSize(), { width: 842, height: 595 });
});

Deno.test("rejects text wider than its measured layout without truncating", async () => {
  const builder = createCertificateTemplateBuilder({
    logoBytes: onePixelPng,
    fontProvider: fonts,
  });
  await assertRejects(
    () =>
      builder.build({
        content: { ...content, titleLine1: "W".repeat(40) },
        signatures: [onePixelPng, onePixelPng],
      }),
    DomainError,
    "TEMPLATE_TEXT_OVERFLOW",
  );
});

Deno.test("rejects a valid long description before it overlaps the signature reservation", async () => {
  const builder = createCertificateTemplateBuilder({
    logoBytes: onePixelPng,
    fontProvider: fonts,
  });
  const longDescription =
    "Por su participación en el curso INSPECCIÓN-ULTRASÓNICA-INDUSTRIAL, MANTENIMIENTO-PREDICTIVO-AVANZADO, EVALUACIÓN-DE-DISCONTINUIDADES, INTERPRETACIÓN-DE-INDICACIONES y CERTIFICACIÓN-DE-COMPETENCIAS-TÉCNICAS.";
  const error = await assertRejects(
    () =>
      builder.build({
        content: { ...content, description: longDescription },
        signatures: [onePixelPng, onePixelPng],
      }),
    DomainError,
    "TEMPLATE_TEXT_OVERFLOW",
  );
  assertEquals(error.fields, ["description"]);
});

Deno.test("checks PNG dimensions before embedding, including malformed headers", async () => {
  const oversized = createCertificateTemplateBuilder({
    logoBytes: png(946, 354),
    fontProvider: fonts,
  });
  await assertRejects(
    () => oversized.build({ content, signatures: [onePixelPng, onePixelPng] }),
    DomainError,
    "TEMPLATE_IMAGE_TOO_LARGE",
  );
  const oversizedSignature = createCertificateTemplateBuilder({
    logoBytes: onePixelPng,
    fontProvider: fonts,
  });
  await assertRejects(
    () =>
      oversizedSignature.build({
        content,
        signatures: [png(640, 214), onePixelPng],
      }),
    DomainError,
    "TEMPLATE_IMAGE_TOO_LARGE",
  );
  const malformed = createCertificateTemplateBuilder({
    logoBytes: new Uint8Array(24),
    fontProvider: fonts,
  });
  await assertRejects(
    () => malformed.build({ content, signatures: [onePixelPng, onePixelPng] }),
    DomainError,
    "TEMPLATE_IMAGE_TOO_LARGE",
  );
});
