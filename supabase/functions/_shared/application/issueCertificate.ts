import {
  type Certificate,
  certificatePdfPath,
  certificateStoredPath,
  certificateTemplatePath,
  decideClaim,
  downloadUrl,
  newCertificateCode,
  printedNameFromRegistration,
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
  // The claim carries no name: the printed one comes from the registration.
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

// Only the status leaves the use case. download-certificate serves the PDF by
// code alone, so the code and both links reach only the registered inbox:
// anyone who knows a registered address may claim, never download.
export type CertificateOutcome = {
  readonly status:
    | "issued"
    | "already_issued"
    | "pending"
    | "issued_email_delayed";
};

// Fixed texts: neither may carry personal data or provider output.
const GENERATION_FAILED = "Certificate generation failed";
const MAIL_FAILED = "MAIL_DELIVERY_FAILED";
const CODE_RANDOM_BYTES = 4;

// Each claim is its own delivery: a key per attempt keeps a resend from being
// swallowed as a replay of an earlier send of the same certificate.
const deliveryKey = (code: string, at: Date): string =>
  `certificate/${code}/${at.getTime()}`;

// Emails an existing certificate to the registered address with the name
// stored on its row. A failed send records why on the row without changing its
// status, so a resend that keeps failing leaves a trace; an external row is
// never modified.
const deliver = async (
  certificate: Certificate,
  input: IssueCertificateInput,
  dependencies: IssueCertificateDependencies,
  now: Date,
  delivered: "issued" | "already_issued",
): Promise<CertificateOutcome> => {
  const { certificates, mailer, events } = dependencies;
  const { code } = certificate;
  if (code === null) throw new Error("Certificate row has no code");
  let emailId: string;
  try {
    const content = await events.findContentByCode(input.eventCode);
    if (content === null) throw new DomainError("EVENT_NOT_FOUND");
    const { subject, html } = renderCertificateDelivery({
      content,
      recipientName: certificate.name,
      siteUrl: dependencies.siteUrl,
      code,
      validationUrl: certificate.validationUrl ??
        validationUrl(dependencies.siteUrl, code),
      // An external certificate has no stored PDF to download.
      certificateUrl: certificate.status === "external"
        ? null
        : downloadUrl(dependencies.supabaseUrl, code),
    });
    ({ id: emailId } = await mailer.send({
      to: input.email,
      subject,
      html,
      idempotencyKey: deliveryKey(code, now),
      tags: [
        { name: "email_type", value: "certificate_delivery" },
        { name: "event", value: input.eventCode },
      ],
    }));
  } catch {
    // The certificate stays valid; the next claim sends it again.
    if (certificate.status !== "external") {
      await certificates.markEmailDelayed(certificate.id, MAIL_FAILED);
    }
    return { status: "issued_email_delayed" };
  }
  if (certificate.status !== "external") {
    await certificates.markEmailed(certificate.id, { emailId, at: now });
  }
  return { status: delivered };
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
  const { certificates, files, renderer } = dependencies;
  const { code } = rendering;
  if (code === null) throw new Error("Rendering row has no code");
  const relativePath = certificatePdfPath(input.eventCode, now, code);

  let stored = false;
  try {
    const templateBytes = await files.read(
      certificateTemplatePath(input.eventCode),
    );
    const bytes = await renderer.render({
      templateBytes,
      name: rendering.name,
      code,
      validationUrl: rendering.validationUrl ??
        validationUrl(dependencies.siteUrl, code),
    });
    await files.upload(relativePath, bytes, "application/pdf");
    stored = true;
    await certificates.markUploaded(rendering.id, {
      storagePath: certificateStoredPath(
        dependencies.storageRoot,
        relativePath,
      ),
      downloadUrl: downloadUrl(dependencies.supabaseUrl, code),
      at: now,
    });
  } catch {
    if (stored) await files.delete(relativePath).catch(() => undefined);
    await certificates.markFailed(rendering.id, GENERATION_FAILED);
    throw new DomainError("CERTIFICATE_GENERATION_FAILED");
  }

  const uploaded = { ...rendering, status: "uploaded" as const };
  return await deliver(uploaded, input, dependencies, now, "issued");
};

// A settled row seen after losing a restart race: the winner's state decides,
// and the winner owns its delivery, so nothing is sent from here.
const settledOutcome = (certificate: Certificate): CertificateOutcome => ({
  status: certificate.status === "uploaded" ||
      certificate.status === "emailed" || certificate.status === "external"
    ? "already_issued"
    : "pending",
});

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
  // Checked only when something will be rendered, so a registered name that
  // cannot be printed never blocks resending an issued certificate.
  const printedName = () => printedNameFromRegistration(registration.name);

  const newCode = () =>
    newCertificateCode(prefix, dependencies.randomBytes(CODE_RANDOM_BYTES));
  let decision = decideClaim(
    await certificates.find(input.email.value, input.eventCode),
    now,
  );

  if (decision.kind === "create") {
    const name = printedName();
    const code = newCode();
    const creation = await certificates.create({
      eventCode: input.eventCode,
      email: input.email.value,
      name,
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
    return await deliver(
      decision.certificate,
      input,
      dependencies,
      now,
      "already_issued",
    );
  }
  if (decision.kind === "pending") return { status: "pending" };
  if (decision.kind === "create") throw new Error("Unexpected claim decision");

  const { certificate } = decision;
  const name = printedName();
  const code = certificate.code ?? newCode();
  const restarted = await certificates.restart(certificate, {
    name,
    registrationId: registration.id,
    code,
    validationUrl: validationUrl(dependencies.siteUrl, code),
    startedAt: now,
  });
  if (restarted === null) {
    const latest = await certificates.find(input.email.value, input.eventCode);
    if (latest === null) throw new Error("Certificate row disappeared");
    return settledOutcome(latest);
  }
  return await generate(restarted, input, dependencies, now);
};
