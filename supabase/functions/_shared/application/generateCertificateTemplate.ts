import {
  certificateTemplatePath,
  validationUrl,
} from "../domain/certificate.ts";
import { parseCertificateTemplateContent } from "../domain/certificateTemplate.ts";
import { DomainError } from "../domain/errors.ts";
import type { CertificateRenderer } from "../ports/certificateRenderer.ts";
import type { CertificateTemplateBuilder } from "../ports/certificateTemplateBuilder.ts";
import type { CertificateTemplateSources } from "../ports/certificateTemplateSources.ts";
import type { Certificates } from "../ports/certificates.ts";
import type { FileReader, FileStorage } from "../ports/fileStorage.ts";

export type GenerateCertificateTemplateInput =
  | { readonly eventCode: string; readonly mode: "preview" }
  | {
    readonly eventCode: string;
    readonly mode: "publish";
    readonly approvalPhrase: string;
    readonly replace: boolean;
  };

export type GenerateCertificateTemplateResult =
  | {
    readonly kind: "preview";
    // The template stamped with a sample person, to be looked at.
    readonly pdf: Uint8Array;
    readonly templateExists: boolean;
    readonly issuedCertificates: number;
    // What the operator must send to publish this event's template.
    readonly approvalPhrase: string;
  }
  | {
    readonly kind: "published";
    readonly templateExists: boolean;
    readonly replaced: boolean;
    readonly issuedCertificates: number;
  };

export type GenerateCertificateTemplateDependencies = {
  readonly sources: CertificateTemplateSources;
  readonly files: FileStorage & FileReader;
  readonly certificates: Pick<Certificates, "countIssued">;
  readonly builder: CertificateTemplateBuilder;
  readonly renderer: CertificateRenderer;
  readonly siteUrl: string;
};

const SAMPLE_NAME = "Nombre Apellido de Ejemplo";
// Not a real code shape, so a stamped preview never validates as a certificate.
const SAMPLE_CODE = "MUESTRA";

export const templateApprovalPhrase = (eventCode: string): string =>
  `PUBLICAR PLANTILLA ${eventCode}`;

// Storage and builder failures are one outcome for the operator; the builder's
// own DomainErrors (text overflow, oversized image) are specific and kept.
const attempt = async <T>(action: () => Promise<T>): Promise<T> => {
  try {
    return await action();
  } catch (error) {
    if (error instanceof DomainError) throw error;
    throw new DomainError("TEMPLATE_GENERATION_FAILED");
  }
};

export const generateCertificateTemplate = async (
  input: GenerateCertificateTemplateInput,
  dependencies: GenerateCertificateTemplateDependencies,
): Promise<GenerateCertificateTemplateResult> => {
  const { eventCode } = input;
  const approvalPhrase = templateApprovalPhrase(eventCode);
  // The phrase is checked before anything is read, built or written.
  if (input.mode === "publish" && input.approvalPhrase !== approvalPhrase) {
    throw new DomainError("APPROVAL_REQUIRED");
  }
  const { sources, files, certificates, builder, renderer } = dependencies;
  const source = await sources.find(eventCode);
  if (source === null) throw new DomainError("EVENT_NOT_FOUND");
  const content = parseCertificateTemplateContent(source);
  const path = certificateTemplatePath(eventCode);
  const templateExists = await attempt(() => files.exists(path));
  if (
    input.mode === "publish" && templateExists && !input.replace
  ) {
    throw new DomainError("TEMPLATE_ALREADY_EXISTS");
  }
  const issuedCertificates = await certificates.countIssued(eventCode);
  const template = await attempt(async () =>
    builder.build({
      content,
      signatures: await Promise.all(
        content.signers.map((signer) => files.read(signer.signaturePath)),
      ),
    })
  );
  if (input.mode === "preview") {
    const pdf = await attempt(() =>
      renderer.render({
        templateBytes: template,
        name: SAMPLE_NAME,
        code: SAMPLE_CODE,
        validationUrl: validationUrl(dependencies.siteUrl, SAMPLE_CODE),
      })
    );
    return {
      kind: "preview",
      pdf,
      templateExists,
      issuedCertificates,
      approvalPhrase,
    };
  }
  if (input.replace) {
    await attempt(() => files.upload(path, template, "application/pdf"));
  } else {
    await attempt(async () => {
      if (files.uploadIfAbsent === undefined) {
        throw new Error("Atomic file creation is unavailable");
      }
      if (
        !await files.uploadIfAbsent(path, template, "application/pdf")
      ) {
        throw new DomainError("TEMPLATE_ALREADY_EXISTS");
      }
    });
  }
  return {
    kind: "published",
    templateExists,
    replaced: templateExists,
    issuedCertificates,
  };
};
