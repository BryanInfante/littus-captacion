import type {
  CertificateRenderer,
  CertificateRendering,
} from "../../ports/certificateRenderer.ts";

// Records what it was asked to stamp and returns recognizable bytes.
export class MemoryCertificateRenderer implements CertificateRenderer {
  readonly renders: CertificateRendering[] = [];
  fail = false;

  render(input: CertificateRendering): Promise<Uint8Array> {
    if (this.fail) return Promise.reject(new Error("Renderer unavailable"));
    this.renders.push(input);
    return Promise.resolve(
      new TextEncoder().encode(`%PDF-memory ${input.code} ${input.name}`),
    );
  }
}
