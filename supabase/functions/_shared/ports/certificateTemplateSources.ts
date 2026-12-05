import type { CertificateTemplateSource } from "../domain/certificateTemplate.ts";

export interface CertificateTemplateSources {
  // The event's template data as stored, or null when the event is unknown.
  find(eventCode: string): Promise<CertificateTemplateSource | null>;
}
