import { loadFontkit, loadPdfLib, loadQrCode } from "../../deps.ts";
import type { CertificateRenderer } from "../../ports/certificateRenderer.ts";
import { buildLayout, nameFontSize, qrPlacement } from "./layout.ts";

type PdfLib = Awaited<ReturnType<typeof loadPdfLib>>;
type PdfDocument = Awaited<ReturnType<PdfLib["PDFDocument"]["create"]>>;
type PdfFont = Awaited<ReturnType<PdfDocument["embedFont"]>>;

// Supplies the bold title font used for the name and the code caption.
export type TitleFontProvider = (
  pdf: PdfDocument,
  lib: PdfLib,
) => Promise<PdfFont>;

// Static per-weight instance served directly by Google Fonts' CDN (not the
// variable-font file from the google/fonts source repo). Needed because
// pdf-lib/@pdf-lib/fontkit's glyph subsetting silently drops most glyphs of a
// variable font; a static weight avoids that bug, and this URL is a stable
// production asset (the same one browsers fetch), unlike the source repo's
// file layout. Do not "modernize" it to a variable font.
const SPACE_GROTESK_BOLD_URL =
  "https://fonts.gstatic.com/s/spacegrotesk/v22/V8mQoQDjQSkFtoMM3T6r8E7mF71Q-gOoraIAEj4PVksjNsdjTQ.ttf";

const fetchFontBytes = async (fetcher: typeof fetch): Promise<Uint8Array> => {
  const response = await fetcher(SPACE_GROTESK_BOLD_URL);
  if (!response.ok) throw new Error(`Font fetch failed (${response.status})`);
  return new Uint8Array(await response.arrayBuffer());
};

const staticSpaceGrotesk = (fetcher: typeof fetch): TitleFontProvider => {
  // One download per warm instance; a failed one is retried by the next render.
  let bytes: Promise<Uint8Array> | undefined;
  return async (pdf) => {
    bytes ??= fetchFontBytes(fetcher).catch((error) => {
      bytes = undefined;
      throw error;
    });
    // Awaited together so a rejected download is never left unobserved.
    const [fontkit, fontBytes] = await Promise.all([loadFontkit(), bytes]);
    pdf.registerFontkit(fontkit);
    return await pdf.embedFont(fontBytes, { subset: true });
  };
};

const base64Bytes = (dataUri: string): Uint8Array => {
  const encoded = dataUri.split(",")[1];
  return Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0));
};

// Stamps only what varies per person onto the event's pre-built template: the
// name, the QR of the validation URL and the code caption under it. Logo,
// signatures and every static label are already in the template, so a render
// stays well inside the Edge Function's compute budget.
export const createCertificateRenderer = (
  options: {
    readonly titleFont?: TitleFontProvider;
    // Used only by the default font provider.
    readonly fetch?: typeof fetch;
  } = {},
): CertificateRenderer => {
  const titleFontOf = options.titleFont ??
    staticSpaceGrotesk(options.fetch ?? ((input, init) => fetch(input, init)));
  return {
    render: async ({ templateBytes, name, code, validationUrl }) => {
      const [lib, qrCode] = await Promise.all([loadPdfLib(), loadQrCode()]);
      const pdf = await lib.PDFDocument.load(templateBytes);
      const page = pdf.getPage(0);
      const black = lib.rgb(0.04, 0.06, 0.08);
      const muted = lib.rgb(0.32, 0.38, 0.45);
      const layout = buildLayout();
      const titleFont = await titleFontOf(pdf, lib);

      const eyebrowY = layout.pageHeight - layout.mainTop;
      page.drawText(name, {
        x: layout.contentX,
        y: eyebrowY - 163,
        size: nameFontSize([...name].length),
        font: titleFont,
        color: black,
      });

      const qr = await pdf.embedPng(
        base64Bytes(
          await qrCode.toDataURL(validationUrl, { margin: 1, width: 192 }),
        ),
      );
      const placement = qrPlacement(layout);
      page.drawImage(qr, {
        x: placement.x,
        y: placement.y,
        width: placement.size,
        height: placement.size,
      });
      const caption = `Código: ${code}`;
      const captionSize = 5.6;
      page.drawText(caption, {
        x: placement.centerX -
          titleFont.widthOfTextAtSize(caption, captionSize) / 2,
        y: placement.captionY,
        size: captionSize,
        font: titleFont,
        color: muted,
      });
      return await pdf.save();
    },
  };
};
