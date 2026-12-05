import type { CertificateTemplateSource } from "../../domain/certificateTemplate.ts";
import type { CertificateTemplateSources } from "../../ports/certificateTemplateSources.ts";

export class MemoryCertificateTemplateSources
  implements CertificateTemplateSources {
  private readonly sources: Map<string, CertificateTemplateSource>;
  readonly lookups: string[] = [];

  constructor(seed: readonly CertificateTemplateSource[] = []) {
    this.sources = new Map(seed.map((source) => [source.eventCode, source]));
  }

  find(eventCode: string): Promise<CertificateTemplateSource | null> {
    this.lookups.push(eventCode);
    return Promise.resolve(this.sources.get(eventCode) ?? null);
  }
}
