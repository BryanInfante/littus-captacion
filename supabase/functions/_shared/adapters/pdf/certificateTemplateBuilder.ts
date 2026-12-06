import { DomainError } from "../../domain/errors.ts";
import type { CertificateTemplateBuild } from "../../ports/certificateTemplateBuilder.ts";
import { loadFontkit, loadPdfLib } from "../../deps.ts";
import {
  buildLayout,
  htmlMm,
  printImageBounds,
  recipientPlacement,
} from "./layout.ts";

type PdfLib = Awaited<ReturnType<typeof loadPdfLib>>;
type PdfDocument = Awaited<ReturnType<PdfLib["PDFDocument"]["create"]>>;
type PdfPage = ReturnType<PdfDocument["addPage"]>;
type PdfFont = Awaited<ReturnType<PdfDocument["embedFont"]>>;

export type CertificateTemplateFonts = {
  readonly spaceGrotesk: PdfFont;
  readonly interRegular: PdfFont;
  readonly interSemiBold: PdfFont;
};

export type CertificateTemplateFontProvider = (
  pdf: PdfDocument,
  lib: PdfLib,
) => Promise<CertificateTemplateFonts>;

const FONT_URLS = {
  spaceGrotesk:
    "https://fonts.gstatic.com/s/spacegrotesk/v22/V8mQoQDjQSkFtoMM3T6r8E7mF71Q-gOoraIAEj4PVksjNsdjTQ.ttf",
  interRegular:
    "https://fonts.gstatic.com/s/inter/v20/UcCO3FwrK3iLTeHuS_nVMrMxCp50SjIw2boKoduKmMEVuLyfMZhrj72A.ttf",
  interSemiBold:
    "https://fonts.gstatic.com/s/inter/v20/UcCO3FwrK3iLTeHuS_nVMrMxCp50SjIw2boKoduKmMEVuGKYMZhrj72A.ttf",
} as const;

const fetchFont = async (url: string, fetcher: typeof fetch) => {
  const response = await fetcher(url);
  if (!response.ok) throw new Error(`Font fetch failed (${response.status})`);
  return new Uint8Array(await response.arrayBuffer());
};

const staticFonts = (
  fetcher: typeof fetch,
): CertificateTemplateFontProvider => {
  let fontBytes:
    | Promise<{
      spaceGrotesk: Uint8Array;
      interRegular: Uint8Array;
      interSemiBold: Uint8Array;
    }>
    | undefined;
  return async (pdf) => {
    fontBytes ??= Promise.all([
      fetchFont(FONT_URLS.spaceGrotesk, fetcher),
      fetchFont(FONT_URLS.interRegular, fetcher),
      fetchFont(FONT_URLS.interSemiBold, fetcher),
    ]).then(([spaceGrotesk, interRegular, interSemiBold]) => ({
      spaceGrotesk,
      interRegular,
      interSemiBold,
    })).catch((error) => {
      fontBytes = undefined;
      throw error;
    });
    const [fontkit, bytes] = await Promise.all([loadFontkit(), fontBytes]);
    pdf.registerFontkit(fontkit);
    const [spaceGrotesk, interRegular, interSemiBold] = await Promise.all([
      pdf.embedFont(bytes.spaceGrotesk, { subset: true }),
      // Subsetting Inter drops glyphs with pdf-lib/@pdf-lib/fontkit.
      pdf.embedFont(bytes.interRegular, { subset: false }),
      pdf.embedFont(bytes.interSemiBold, { subset: false }),
    ]);
    return { spaceGrotesk, interRegular, interSemiBold };
  };
};

const pngDimensions = (
  bytes: Uint8Array,
): { width: number; height: number } => {
  const signature = [137, 80, 78, 71, 13, 10, 26, 10];
  if (
    bytes.length < 24 ||
    signature.some((value, index) => bytes[index] !== value) ||
    new TextDecoder().decode(bytes.subarray(12, 16)) !== "IHDR"
  ) {
    throw new DomainError("TEMPLATE_IMAGE_TOO_LARGE", ["image"]);
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
};

const maxPixels = (points: number): number => Math.round(points * 300 / 72);

const checkPngSize = (
  bytes: Uint8Array,
  maxWidth: number,
  maxHeight: number,
  field: string,
): void => {
  const { width, height } = pngDimensions(bytes);
  if (width < 1 || height < 1 || width > maxWidth || height > maxHeight) {
    throw new DomainError("TEMPLATE_IMAGE_TOO_LARGE", [field]);
  }
};

const drawMeasuredText = (
  page: PdfPage,
  text: string,
  options: {
    readonly x: number;
    readonly y: number;
    readonly maxWidth: number;
    readonly size: number;
    readonly font: PdfFont;
    readonly color: ReturnType<PdfLib["rgb"]>;
    readonly field: string;
  },
): number => {
  const width = options.font.widthOfTextAtSize(text, options.size);
  if (width > options.maxWidth) {
    throw new DomainError("TEMPLATE_TEXT_OVERFLOW", [options.field]);
  }
  page.drawText(text, {
    x: options.x,
    y: options.y,
    size: options.size,
    font: options.font,
    color: options.color,
  });
  return width;
};

const drawWrappedText = (
  page: PdfPage,
  text: string,
  options: {
    readonly x: number;
    readonly y: number;
    readonly maxWidth: number;
    readonly size: number;
    readonly lineHeight: number;
    readonly font: PdfFont;
    readonly color: ReturnType<PdfLib["rgb"]>;
    readonly field: string;
  },
): number => {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/)) {
    const candidate = line === "" ? word : `${line} ${word}`;
    if (
      options.font.widthOfTextAtSize(candidate, options.size) <=
        options.maxWidth
    ) {
      line = candidate;
    } else {
      if (line === "") {
        throw new DomainError("TEMPLATE_TEXT_OVERFLOW", [options.field]);
      }
      lines.push(line);
      line = word;
    }
  }
  if (line !== "") lines.push(line);
  lines.forEach((lineText, index) => {
    drawMeasuredText(page, lineText, {
      ...options,
      y: options.y - index * options.lineHeight,
      field: options.field,
    });
  });
  return lines.length;
};

export const createCertificateTemplateBuilder = (options: {
  readonly logoBytes: Uint8Array;
  readonly fontProvider?: CertificateTemplateFontProvider;
  readonly fetch?: typeof fetch;
}): { build(input: CertificateTemplateBuild): Promise<Uint8Array> } => {
  const fontProvider = options.fontProvider ??
    staticFonts(options.fetch ?? ((input, init) => fetch(input, init)));
  return {
    build: async ({ content, signatures }) => {
      const layout = buildLayout();
      checkPngSize(
        options.logoBytes,
        maxPixels(printImageBounds.logoWidth),
        maxPixels(printImageBounds.logoHeight),
        "logo",
      );
      if (signatures.length !== content.signers.length) {
        throw new DomainError("TEMPLATE_IMAGE_TOO_LARGE", ["signatures"]);
      }
      const signatureMaxWidth = maxPixels(printImageBounds.signatureWidth);
      const signatureMaxHeight = maxPixels(printImageBounds.signatureHeight);
      signatures.forEach((bytes, index) =>
        checkPngSize(
          bytes,
          signatureMaxWidth,
          signatureMaxHeight,
          `signers[${index + 1}].signature_path`,
        )
      );

      const lib = await loadPdfLib();
      const pdf = await lib.PDFDocument.create();
      const fonts = await fontProvider(pdf, lib);
      const page = pdf.addPage([layout.pageWidth, layout.pageHeight]);
      const white = lib.rgb(1, 1, 1);
      const black = lib.rgb(0.04, 0.06, 0.08);
      const cyan = lib.rgb(0, 174 / 255, 239 / 255);
      const muted = lib.rgb(0.32, 0.38, 0.45);
      const border = lib.rgb(0.91, 0.93, 0.94);
      const eyebrowY = layout.pageHeight - layout.mainTop;
      const mainX = layout.contentX;

      page.drawRectangle({
        x: 0,
        y: 0,
        width: layout.pageWidth,
        height: layout.pageHeight,
        color: white,
      });
      const gradientSteps = 96;
      for (let index = 0; index < gradientSteps; index++) {
        const amount = index / (gradientSteps - 1);
        page.drawRectangle({
          x: index * layout.pageWidth / gradientSteps,
          y: layout.pageHeight - layout.topRuleHeight,
          width: layout.pageWidth / gradientSteps + 0.5,
          height: layout.topRuleHeight,
          color: lib.rgb(
            0.04 * (1 - amount),
            0.06 * (1 - amount) + 174 / 255 * amount,
            0.08 * (1 - amount) + 239 / 255 * amount,
          ),
        });
      }
      const cornerX = layout.pageWidth - htmlMm(25);
      const cornerY = htmlMm(42);
      for (const radius of [htmlMm(72), htmlMm(54), htmlMm(36)]) {
        page.drawEllipse({
          x: cornerX,
          y: cornerY,
          xScale: radius,
          yScale: radius,
          borderColor: border,
          borderWidth: 2,
        });
      }

      const logo = await pdf.embedPng(options.logoBytes);
      const logoWidth = layout.logoHeight * logo.width / logo.height;
      page.drawImage(logo, {
        x: layout.contentX,
        y: layout.pageHeight - layout.contentTop - layout.logoHeight +
          layout.logoShiftY,
        width: logoWidth,
        height: layout.logoHeight,
      });

      drawMeasuredText(page, "CERTIFICADO DE ASISTENCIA", {
        x: mainX + htmlMm(11),
        y: eyebrowY,
        maxWidth: htmlMm(120),
        size: 9.5,
        font: fonts.interSemiBold,
        color: cyan,
        field: "title_line_1",
      });
      page.drawLine({
        start: { x: mainX, y: eyebrowY + 5 },
        end: { x: mainX + htmlMm(8), y: eyebrowY + 5 },
        thickness: 2,
        color: black,
      });
      const titleTopY = eyebrowY - 49;
      const titleWidth = htmlMm(176);
      drawMeasuredText(page, content.titleLine1, {
        x: mainX,
        y: titleTopY,
        maxWidth: titleWidth,
        size: 32,
        font: fonts.spaceGrotesk,
        color: black,
        field: "title_line_1",
      });
      let titleY = titleTopY - 37;
      if (content.titleLine2 !== null) {
        drawMeasuredText(page, content.titleLine2, {
          x: mainX,
          y: titleY,
          maxWidth: titleWidth,
          size: 32,
          font: fonts.spaceGrotesk,
          color: black,
          field: "title_line_2",
        });
        titleY -= 37;
      }
      const recipient = recipientPlacement(layout, content.titleLine2 !== null);
      const awardedY = recipient.awardedY;
      drawMeasuredText(page, "otorgado a", {
        x: mainX,
        y: awardedY,
        maxWidth: htmlMm(100),
        size: 11,
        font: fonts.interRegular,
        color: muted,
        field: "title_line_1",
      });
      page.drawRectangle({
        x: mainX,
        y: recipient.underlineY,
        width: htmlMm(44),
        height: 3,
        color: cyan,
      });
      const descriptionY = awardedY - 84;
      const descriptionLines = drawWrappedText(page, content.description, {
        x: mainX,
        y: descriptionY,
        maxWidth: htmlMm(154),
        size: 11.5,
        lineHeight: 18,
        font: fonts.interRegular,
        color: muted,
        field: "description",
      });
      const detailsY = descriptionY - descriptionLines * 18 - 19;
      const signatureTopY = layout.contentBottom + 42 +
        layout.signatureSpaceHeight;
      if (detailsY - 20 < signatureTopY + 10) {
        throw new DomainError("TEMPLATE_TEXT_OVERFLOW", ["description"]);
      }
      drawMeasuredText(page, "DURACIÓN", {
        x: mainX,
        y: detailsY,
        maxWidth: htmlMm(30),
        size: 7.6,
        font: fonts.interSemiBold,
        color: muted,
        field: "duration",
      });
      drawMeasuredText(page, content.durationText, {
        x: mainX,
        y: detailsY - 20,
        maxWidth: htmlMm(30),
        size: 13,
        font: fonts.spaceGrotesk,
        color: black,
        field: "duration",
      });
      const dateX = mainX + htmlMm(32);
      drawMeasuredText(page, "FECHA", {
        x: dateX,
        y: detailsY,
        maxWidth: htmlMm(100),
        size: 7.6,
        font: fonts.interSemiBold,
        color: muted,
        field: "date",
      });
      drawMeasuredText(page, content.dateText, {
        x: dateX,
        y: detailsY - 20,
        maxWidth: htmlMm(100),
        size: 13,
        font: fonts.spaceGrotesk,
        color: black,
        field: "date",
      });

      const footerY = layout.contentBottom;
      const signatureLineY = footerY + 42;
      for (const [index, signer] of content.signers.entries()) {
        const x = layout.contentX + (index === 0 ? 0 : htmlMm(90));
        const imageBytes = signatures[index];
        const image = await pdf.embedPng(imageBytes);
        const imageHeight = layout.signatureSpaceHeight;
        const imageWidth = imageHeight * image.width / image.height;
        if (imageWidth > layout.signatureLineWidth) {
          throw new DomainError("TEMPLATE_IMAGE_TOO_LARGE", [
            `signers[${index + 1}].signature_path`,
          ]);
        }
        page.drawImage(image, {
          x: x + (layout.signatureLineWidth - imageWidth) / 2,
          y: signatureLineY + 4,
          width: imageWidth,
          height: imageHeight,
        });
        page.drawLine({
          start: { x, y: signatureLineY },
          end: { x: x + layout.signatureLineWidth, y: signatureLineY },
          thickness: 1.5,
          color: black,
        });
        const nameY = signatureLineY - 26;
        drawMeasuredText(page, signer.name, {
          x,
          y: nameY,
          maxWidth: layout.signatureLineWidth,
          size: 12.5,
          font: fonts.spaceGrotesk,
          color: black,
          field: `signers[${index + 1}].name`,
        });
        drawMeasuredText(page, signer.role, {
          x,
          y: nameY - 16,
          maxWidth: layout.signatureLineWidth,
          size: 8.8,
          font: fonts.interRegular,
          color: muted,
          field: `signers[${index + 1}].role`,
        });
      }
      return await pdf.save();
    },
  };
};
