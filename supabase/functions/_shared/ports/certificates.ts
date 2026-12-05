import type { Certificate } from "../domain/certificate.ts";

export type NewCertificate = {
  readonly eventCode: string;
  readonly email: string;
  readonly name: string;
  readonly registrationId: string;
  readonly code: string;
  readonly validationUrl: string;
  readonly startedAt: Date;
};

export type RenderingRestart = {
  readonly name: string;
  readonly registrationId: string;
  readonly code: string;
  readonly validationUrl: string;
  readonly startedAt: Date;
};

export type CertificateCreation = {
  // False when another request created the row first: `certificate` is theirs.
  readonly created: boolean;
  readonly certificate: Certificate;
};

// The issuance state machine is persisted here: every step of a claim
// (rendering, uploaded, emailed, failed) is a row transition.
export interface Certificates {
  find(email: string, eventCode: string): Promise<Certificate | null>;
  // Inserts a `rendering` row. A unique (email, event) conflict returns the
  // existing row instead of failing.
  create(input: NewCertificate): Promise<CertificateCreation>;
  // Moves a non-final row back to `rendering` for another attempt, only if it
  // is still in the state the caller read; null when another request won.
  restart(
    current: Certificate,
    input: RenderingRestart,
  ): Promise<Certificate | null>;
  markUploaded(
    id: string,
    upload: {
      readonly storagePath: string;
      readonly downloadUrl: string;
      readonly at: Date;
    },
  ): Promise<void>;
  // Records the latest delivery and clears the reason a failed send left.
  markEmailed(
    id: string,
    delivery: { readonly emailId: string; readonly at: Date },
  ): Promise<void>;
  // The status does not change; only the reason of the failed send is kept.
  markEmailDelayed(id: string, error: string): Promise<void>;
  markFailed(id: string, error: string): Promise<void>;
  // Certificates of the event that exist for someone: uploaded, emailed or
  // issued elsewhere. Rows still rendering or failed do not count.
  countIssued(eventCode: string): Promise<number>;
}
