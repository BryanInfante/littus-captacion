import type {
  CertificateTemplateBuild,
  CertificateTemplateBuilder,
} from "../../ports/certificateTemplateBuilder.ts";

// Records what it was asked to build and returns recognizable bytes.
export class MemoryCertificateTemplateBuilder
  implements CertificateTemplateBuilder {
  readonly builds: CertificateTemplateBuild[] = [];
  fail: Error | null = null;

  build(input: CertificateTemplateBuild): Promise<Uint8Array> {
    if (this.fail !== null) return Promise.reject(this.fail);
    this.builds.push(input);
    return Promise.resolve(
      new TextEncoder().encode(`%PDF-built ${input.content.eventCode}`),
    );
  }
}
