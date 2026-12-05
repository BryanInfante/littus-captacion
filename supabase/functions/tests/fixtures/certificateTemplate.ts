import type { CertificateTemplateSource } from "../../_shared/domain/certificateTemplate.ts";
import { MemoryCertificateRenderer } from "../../_shared/adapters/memory/certificateRenderer.ts";
import { MemoryCertificateTemplateBuilder } from "../../_shared/adapters/memory/certificateTemplateBuilder.ts";
import { MemoryCertificateTemplateSources } from "../../_shared/adapters/memory/certificateTemplateSources.ts";
import { MemoryCertificates } from "../../_shared/adapters/memory/certificates.ts";
import { MemoryFileStorage } from "../../_shared/adapters/memory/fileStorage.ts";
import type { GenerateCertificateTemplateDependencies } from "../../_shared/application/generateCertificateTemplate.ts";
import { EVENT_CODE, SITE } from "./certificate.ts";

export const SIGNATURE_ONE = new TextEncoder().encode("signature-one");
export const SIGNATURE_TWO = new TextEncoder().encode("signature-two");

export const templateSource = (
  overrides: Partial<CertificateTemplateSource> = {},
): CertificateTemplateSource => ({
  eventCode: EVENT_CODE,
  titleLine1: "Domina la lectura",
  titleLine2: "del Scan A",
  description: "Webinar sobre la interpretacion de la senal ultrasonica.",
  durationText: "2 horas",
  dateText: "3 de julio de 2026",
  signers: [
    {
      name: "Ana Perez",
      role: "Directora tecnica",
      signaturePath: "firmas/ana-perez.png",
    },
    {
      name: "Luis Mora",
      role: "Instructor",
      signaturePath: "firmas/luis_mora.png",
    },
  ],
  ...overrides,
});

export const templateWorld = async (options: {
  source?: CertificateTemplateSource | null;
  existingTemplate?: boolean;
} = {}) => {
  const source = options.source === undefined
    ? templateSource()
    : options.source;
  const sources = new MemoryCertificateTemplateSources(
    source === null ? [] : [source],
  );
  const files = new MemoryFileStorage();
  await files.upload(
    "firmas/ana-perez.png",
    SIGNATURE_ONE,
    "image/png",
  );
  await files.upload(
    "firmas/luis_mora.png",
    SIGNATURE_TWO,
    "image/png",
  );
  if (options.existingTemplate === true) {
    await files.upload(
      `plantillas/${EVENT_CODE}.pdf`,
      new TextEncoder().encode("%PDF-old"),
      "application/pdf",
    );
  }
  const certificates = new MemoryCertificates();
  const builder = new MemoryCertificateTemplateBuilder();
  const renderer = new MemoryCertificateRenderer();
  const dependencies: GenerateCertificateTemplateDependencies = {
    sources,
    files,
    certificates,
    builder,
    renderer,
    siteUrl: SITE,
  };
  return { dependencies, sources, files, certificates, builder, renderer };
};
