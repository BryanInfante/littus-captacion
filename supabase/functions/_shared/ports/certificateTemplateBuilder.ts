import type { CertificateTemplateContent } from "../domain/certificateTemplate.ts";

export type CertificateTemplateBuild = {
  readonly content: CertificateTemplateContent;
  // PNG bytes, in the order of `content.signers`.
  readonly signatures: readonly Uint8Array[];
};

export interface CertificateTemplateBuilder {
  // Lays out the static part of the certificate: everything except what varies
  // per person. Rejects with a DomainError when the content does not fit.
  build(input: CertificateTemplateBuild): Promise<Uint8Array>;
}
