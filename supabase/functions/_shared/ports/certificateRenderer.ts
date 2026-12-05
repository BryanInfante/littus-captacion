export type CertificateRendering = {
  // The pre-built PDF of the event: static layout, signatures and labels.
  readonly templateBytes: Uint8Array;
  readonly name: string;
  readonly code: string;
  // Encoded in the QR printed on the certificate.
  readonly validationUrl: string;
};

export interface CertificateRenderer {
  // Stamps only what varies per person onto the event template.
  render(input: CertificateRendering): Promise<Uint8Array>;
}
