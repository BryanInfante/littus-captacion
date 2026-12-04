import {
  type Certificate,
  certificatePdfPath,
  certificateStoredPath,
  certificateTemplatePath,
  decideClaim,
  downloadUrl,
  newCertificateCode,
  requireCertificatePrefix,
  validationUrl,
} from "../domain/certificate.ts";
import type { Email } from "../domain/email.ts";
import { DomainError } from "../domain/errors.ts";
import { renderCertificateDelivery } from "../email/certificateDelivery.ts";
import type { CertificateRenderer } from "../ports/certificateRenderer.ts";
import type { Certificates } from "../ports/certificates.ts";
import type { Events } from "../ports/events.ts";
import type { FileReader, FileStorage } from "../ports/fileStorage.ts";
import type { Mailer } from "../ports/mailer.ts";
import type { Registrations } from "../ports/registrations.ts";

export type IssueCertificateInput = {
  readonly eventCode: string;
  // Already normalized (see parseCertificateName): it is what gets printed.
  readonly name: string;
  readonly email: Email;
};

export type IssueCertificateDependencies = {
  readonly events: Events;
  readonly registrations: Registrations;
  readonly certificates: Certificates;
  readonly files: FileStorage & FileReader;
  readonly renderer: CertificateRenderer;
  readonly mailer: Mailer;
  readonly randomBytes: (length: number) => Uint8Array;
  // Public site origin (validation links, brand assets).
  readonly siteUrl: string;
  // Project origin that serves download-certificate.
  readonly supabaseUrl: string;
  // Configured storage root, kept in front of the stored PDF path.
  readonly storageRoot: string;
};

export type CertificateOutcome = {
  readonly status:
    | "issued"
    | "already_issued"
    | "pending"
    | "issued_email_delayed";
  readonly code: string;
  readonly validationUrl: string;
  // Null only for a certificate issued outside this system (no stored PDF).
  readonly certificateUrl: string | null;
};

// Fixed texts: neither may carry personal data or provider output.
const GENERATION_FAILED = "Certificate generation failed";
const MAIL_FAILED = "MAIL_DELIVERY_FAILED";
const CODE_RANDOM_BYTES = 4;

const outcomeFor = (
  status: CertificateOutcome["status"],
  certificate: Certificate,
  dependencies: IssueCertificateDependencies,
): CertificateOutcome => {
  if (certificate.code === null) {
    throw new Error("Certificate row has no code");
  }
  return {
    status,
    code: certificate.code,
    validationUrl: certificate.validationUrl ??
      validationUrl(dependencies.siteUrl, certificate.code),
    certificateUrl: certificate.status === "external"
      ? null
      : downloadUrl(dependencies.supabaseUrl, certificate.code),
  };
};

// Renders, stores and emails one certificate whose row is already `rendering`.
// Each step is a row transition; a failure after the upload removes the file
// so no orphan PDF outlives a row that does not point at it.
const generate = async (
  rendering: Certificate,
  input: IssueCertificateInput,
  dependencies: IssueCertificateDependencies,
  now: Date,
): Promise<CertificateOutcome> => {
  const { certificates, files, renderer, mailer, events } = dependencies;
  const { code } = rendering;
  if (code === null) throw new Error("Rendering row has no code");
  const claimUrl = rendering.validationUrl ??
    validationUrl(dependencies.siteUrl, code);
  const certificateUrl = downloadUrl(dependencies.supabaseUrl, code);
  const relativePath = certificatePdfPath(input.eventCode, now, code);

  let stored = false;
  try {
    const templateBytes = await files.read(
      certificateTemplatePath(input.eventCode),
    );
    const bytes = await renderer.render({
      templateBytes,
      name: input.name,
      code,
      validationUrl: claimUrl,
    });
    await files.upload(relativePath, bytes, "application/pdf");
    stored = true;
    await certificates.markUploaded(rendering.id, {
      storagePath: certificateStoredPath(
        dependencies.storageRoot,
        relativePath,
      ),
      downloadUrl: certificateUrl,
      at: now,
    });
  } catch {
    if (stored) await files.delete(relativePath).catch(() => undefined);
    await certificates.markFailed(rendering.id, GENERATION_FAILED);
    throw new DomainError("CERTIFICATE_GENERATION_FAILED");
  }

  const uploaded = { ...rendering, status: "uploaded" as const };
  let emailId: string;
  try {
    const content = await events.findContentByCode(input.eventCode);
    if (content === null) throw new DomainError("EVENT_NOT_FOUND");
    const { subject, html } = renderCertificateDelivery({
      content,
      recipientName: input.name,
      siteUrl: dependencies.siteUrl,
      code,
      validationUrl: claimUrl,
      certificateUrl,
    });
    ({ id: emailId } = await mailer.send({
      to: input.email,
      subject,
      html,
      idempotencyKey: `certificate/${code}`,
      tags: [
        { name: "email_type", value: "certificate_delivery" },
        { name: "event", value: input.eventCode },
      ],
    }));
  } catch {
    // The PDF is stored and valid: a later claim answers already_issued with a
    // working download link instead of rendering again.
    await certificates.markEmailDelayed(rendering.id, MAIL_FAILED);
    return outcomeFor("issued_email_delayed", uploaded, dependencies);
  }
  await certificates.markEmailed(rendering.id, { emailId, at: now });
  return outcomeFor("issued", uploaded, dependencies);
};

// A settled row seen after losing a race: the winner's state decides.
const settledOutcome = (
  certificate: Certificate,
  dependencies: IssueCertificateDependencies,
): CertificateOutcome =>
  outcomeFor(
    certificate.status === "uploaded" || certificate.status === "emailed" ||
      certificate.status === "external"
      ? "already_issued"
      : "pending",
    certificate,
    dependencies,
  );

// The claim of a certificate by someone registered to the event. Idempotent:
// the row for (email, event) is the source of truth for what already happened.
export const issueCertificate = async (
  input: IssueCertificateInput,
  dependencies: IssueCertificateDependencies,
  now: Date,
): Promise<CertificateOutcome> => {
  const { events, registrations, certificates } = dependencies;
  const prefix = requireCertificatePrefix(
    await events.findByCode(input.eventCode),
  );
  const registration = await registrations.findByEmailAndEvent(
    input.email,
    input.eventCode,
  );
  if (registration === null) throw new DomainError("NOT_REGISTERED");

  const newCode = () =>
    newCertificateCode(prefix, dependencies.randomBytes(CODE_RANDOM_BYTES));
  let decision = decideClaim(
    await certificates.find(input.email.value, input.eventCode),
    now,
  );

  if (decision.kind === "create") {
    const code = newCode();
    const creation = await certificates.create({
      eventCode: input.eventCode,
      email: input.email.value,
      name: input.name,
      registrationId: registration.id,
      code,
      validationUrl: validationUrl(dependencies.siteUrl, code),
      startedAt: now,
    });
    // A unique (email, event) conflict hands back the row another request
    // created first; it is judged like any other existing row.
    if (creation.created) {
      return await generate(creation.certificate, input, dependencies, now);
    }
    decision = decideClaim(creation.certificate, now);
  }

  if (decision.kind === "already_issued") {
    return outcomeFor("already_issued", decision.certificate, dependencies);
  }
  if (decision.kind === "pending") {
    return outcomeFor("pending", decision.certificate, dependencies);
  }
  if (decision.kind === "create") throw new Error("Unexpected claim decision");

  const { certificate } = decision;
  const code = certificate.code ?? newCode();
  const restarted = await certificates.restart(certificate, {
    name: input.name,
    registrationId: registration.id,
    code,
    validationUrl: validationUrl(dependencies.siteUrl, code),
    startedAt: now,
  });
  if (restarted === null) {
    const latest = await certificates.find(input.email.value, input.eventCode);
    if (latest === null) throw new Error("Certificate row disappeared");
    return settledOutcome(latest, dependencies);
  }
  return await generate(restarted, input, dependencies, now);
};
