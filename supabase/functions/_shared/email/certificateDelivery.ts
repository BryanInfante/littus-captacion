import type { EventContent } from "../domain/event.ts";
import {
  detailRow,
  escapeHtml,
  primaryButton,
  secondaryButton,
} from "./html.ts";
import type { RenderedEmail } from "./registrationConfirmation.ts";

export type CertificateDeliveryInput = {
  readonly content: EventContent;
  // The name printed on the certificate.
  readonly recipientName: string;
  // Public site origin; the brand assets are served from it.
  readonly siteUrl: string;
  readonly code: string;
  readonly validationUrl: string;
  // Null for a certificate issued outside this system: it has no stored PDF.
  readonly certificateUrl: string | null;
};

const present = (value: string | null): value is string =>
  value !== null && value.trim() !== "";

// Same visual system as the registration confirmation (dark header with logo,
// cyan eyebrow, bordered detail card, cyan primary button, dark footer). It is
// an operational email, sent regardless of marketing consent: a thank-you and a
// delivery note, never a promotion of other events.
export const renderCertificateDelivery = (
  input: CertificateDeliveryInput,
): RenderedEmail => {
  const { content } = input;
  const firstName = escapeHtml(
    input.recipientName.trim().split(/\s+/)[0] || "profesional",
  );
  const fullName = escapeHtml(input.recipientName);
  const title = escapeHtml(content.title);

  const details = [
    ...(present(content.durationText)
      ? [["Duración", content.durationText] as const]
      : []),
    ...(present(content.dateText)
      ? [["Fecha", content.dateText] as const]
      : []),
    ["Código", input.code] as const,
  ];
  const detailRows = details.map(([label, value], index) =>
    detailRow(label, value, index === details.length - 1)
  ).join("\n              ");

  const buttons = input.certificateUrl === null
    ? primaryButton(input.validationUrl, "Validar certificado")
    : `${primaryButton(input.certificateUrl, "Descargar certificado")}
              ${secondaryButton(input.validationUrl, "Validar certificado")}`;

  const logoUrl = escapeHtml(`${input.siteUrl}/brand/assets/logo-dark.png`);

  const html = `<!doctype html>
<html lang="es">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="color-scheme" content="light" />
    <meta name="supported-color-schemes" content="light" />
    <title>Tu certificado ECCIA está listo</title>
  </head>
  <body style="margin:0;padding:0;background:#f3f5f7;color:#111318;font-family:Arial,Helvetica,sans-serif">
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">Gracias por participar en ${title}. Tu certificado de asistencia ya está disponible.</div>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;background:#f3f5f7">
      <tr><td align="center" style="padding:32px 16px">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;max-width:600px;overflow:hidden;border:1px solid #d9dee3;border-radius:8px;background:#fff">
          <tr><td style="padding:24px 32px;background:#0A0E13">
            <img src="${logoUrl}" width="190" alt="ECCIA, división de Littus Group America" style="display:block;width:190px;max-width:100%;height:auto;border:0" />
          </td></tr>
          <tr><td style="padding:40px 32px 16px">
            <p style="margin:0 0 12px;color:#00AEEF;font-size:12px;font-weight:700;line-height:1.4;letter-spacing:1.5px;text-transform:uppercase">Certificado de asistencia</p>
            <h1 style="margin:0;color:#111318;font-size:30px;font-weight:700;line-height:1.2;letter-spacing:-.6px">¡Gracias por acompañarnos, ${firstName}!</h1>
          </td></tr>
          <tr><td style="padding:16px 32px 40px;color:#2D333B;font-size:16px;line-height:1.7">
            <p style="margin:0 0 20px">Fue un gusto contar con tu participación en <strong>${title}</strong>.</p>
            <p style="margin:0 0 20px">Tu certificado ya está listo a nombre de <strong>${fullName}</strong>:</p>
            <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 24px;border:1px solid #D9DEE3;border-radius:8px"><tr><td style="padding:20px 22px">
              ${detailRows}
            </td></tr></table>
            <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 24px">
              ${buttons}
            </table>
            <p style="margin:0">Si necesitas ayuda con tu certificado, responde directamente a este correo.</p>
          </td></tr>
          <tr><td style="padding:28px 32px;border-top:1px solid #1E2329;background:#0A0E13">
            <p style="margin:0 0 8px;color:#F0F6FC;font-size:13px;font-weight:700;line-height:1.5">ECCIA · Littus Group America</p>
            <p style="margin:0;color:#C9D1D9;font-size:12px;line-height:1.6">Este es un mensaje operativo relacionado con tu certificado de asistencia.</p>
          </td></tr>
        </table>
      </td></tr>
    </table>
  </body>
</html>`;

  return {
    subject: "¡Gracias por participar! Tu certificado ECCIA está listo",
    html,
  };
};
