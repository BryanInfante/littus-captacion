// Geometry of the certificate PDF. It mirrors the design reference
// `public/certificado.html` in millimeters, converted to PDF points: change the
// reference and this layout together.
const MM_TO_PT = 72 / 25.4;

export const htmlMm = (value: number): number => value * MM_TO_PT;

export const buildLayout = () => ({
  pageWidth: 842,
  pageHeight: 595,
  topRuleHeight: htmlMm(3),
  contentX: htmlMm(22),
  contentTop: htmlMm(12),
  contentBottom: htmlMm(14),
  logoHeight: htmlMm(30),
  logoShiftY: 12,
  qrCardSize: htmlMm(43),
  qrCardPadding: htmlMm(3),
  qrImageSize: htmlMm(31),
  qrCaptionBottomPadding: htmlMm(3),
  mainTop: 184 - htmlMm(12.5),
  signatureSpaceHeight: htmlMm(18),
  signatureLineWidth: htmlMm(72),
  cornerSize: htmlMm(130),
});

export type Layout = ReturnType<typeof buildLayout>;

// Reserve the same two-line title band whether or not line two is present, so
// the recipient label and underline never enter the renderer's stamped-name band.
export const recipientPlacement = (
  layout: Layout,
  _hasSecondTitleLine: boolean,
) => {
  const eyebrowY = layout.pageHeight - layout.mainTop;
  const titleTopY = eyebrowY - 49;
  const awardedY = titleTopY - 37 - 37 - 4;
  return {
    awardedY,
    underlineY: awardedY - 48,
    nameY: eyebrowY - 163,
  };
};

// Image source limits at 300 ppi, derived from the physical print geometry.
export const printImageBounds = {
  logoWidth: htmlMm(80),
  logoHeight: htmlMm(30),
  signatureWidth: htmlMm(72),
  signatureHeight: htmlMm(18),
} as const;

// Where the QR image and its code caption go inside the template's QR card.
export const qrPlacement = (layout: Layout) => {
  const cardX = layout.pageWidth - layout.contentX - layout.qrCardSize;
  const cardY = layout.pageHeight - layout.contentTop - htmlMm(10) -
    layout.qrCardSize;
  const y = cardY + layout.qrCardSize - layout.qrCardPadding -
    layout.qrImageSize;
  return {
    x: cardX + (layout.qrCardSize - layout.qrImageSize) / 2,
    y,
    size: layout.qrImageSize,
    centerX: cardX + layout.qrCardSize / 2,
    captionY: y - 52,
  };
};

// The name is the one dynamic text of unbounded length (up to 160 characters).
export const nameFontSize = (length: number): number =>
  length > 34 ? 22 : length > 26 ? 25 : 27;
