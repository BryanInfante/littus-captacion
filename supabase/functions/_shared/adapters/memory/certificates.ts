import type { Certificate } from "../../domain/certificate.ts";
import type {
  CertificateCreation,
  Certificates,
  NewCertificate,
  RenderingRestart,
} from "../../ports/certificates.ts";

// Mirrors the unique (email, event) constraint and the status transitions of
// the Supabase adapter, so use cases run against the same rules in tests.
export class MemoryCertificates implements Certificates {
  private readonly rows = new Map<string, Certificate>();

  constructor(seed: readonly Certificate[] = []) {
    for (const certificate of seed) {
      this.rows.set(certificate.id, { ...certificate });
    }
  }

  // A row that exists before the test starts (for example one issued elsewhere).
  seed(certificate: Certificate): void {
    this.rows.set(certificate.id, { ...certificate });
  }

  all(): Certificate[] {
    return [...this.rows.values()].map((row) => ({ ...row }));
  }

  find(email: string, eventCode: string): Promise<Certificate | null> {
    const row = this.findRow(email, eventCode);
    return Promise.resolve(row === undefined ? null : { ...row });
  }

  create(input: NewCertificate): Promise<CertificateCreation> {
    // No await between the check and the insert: concurrent calls cannot both
    // pass, like the unique index.
    const existing = this.findRow(input.email, input.eventCode);
    if (existing !== undefined) {
      return Promise.resolve({ created: false, certificate: { ...existing } });
    }
    if ([...this.rows.values()].some((row) => row.code === input.code)) {
      return Promise.reject(new Error("Certificate code already in use"));
    }
    const certificate: Certificate = {
      id: crypto.randomUUID(),
      eventCode: input.eventCode,
      email: input.email,
      name: input.name,
      registrationId: input.registrationId,
      code: input.code,
      validationUrl: input.validationUrl,
      storagePath: null,
      status: "rendering",
      renderingStartedAt: input.startedAt,
      attempts: 1,
      error: null,
    };
    this.rows.set(certificate.id, certificate);
    return Promise.resolve({ created: true, certificate: { ...certificate } });
  }

  restart(
    current: Certificate,
    input: RenderingRestart,
  ): Promise<Certificate | null> {
    const row = this.rows.get(current.id);
    if (
      row === undefined || row.status !== current.status ||
      row.attempts !== current.attempts
    ) return Promise.resolve(null);
    const next: Certificate = {
      ...row,
      name: input.name,
      registrationId: input.registrationId,
      code: row.code ?? input.code,
      validationUrl: row.validationUrl ?? input.validationUrl,
      status: "rendering",
      renderingStartedAt: input.startedAt,
      attempts: row.attempts + 1,
      error: null,
    };
    this.rows.set(row.id, next);
    return Promise.resolve({ ...next });
  }

  markUploaded(
    id: string,
    upload: {
      readonly storagePath: string;
      readonly downloadUrl: string;
      readonly at: Date;
    },
  ): Promise<void> {
    return this.update(id, {
      status: "uploaded",
      storagePath: upload.storagePath,
    });
  }

  markEmailed(
    id: string,
    _delivery: { readonly emailId: string; readonly at: Date },
  ): Promise<void> {
    return this.update(id, { status: "emailed", error: null });
  }

  markEmailDelayed(id: string, error: string): Promise<void> {
    return this.update(id, { error });
  }

  markFailed(id: string, error: string): Promise<void> {
    return this.update(id, { status: "failed", error });
  }

  countIssued(eventCode: string): Promise<number> {
    const issued: ReadonlySet<string> = new Set([
      "uploaded",
      "emailed",
      "external",
    ]);
    return Promise.resolve(
      [...this.rows.values()].filter((row) =>
        row.eventCode === eventCode && issued.has(row.status)
      ).length,
    );
  }

  private findRow(email: string, eventCode: string): Certificate | undefined {
    return [...this.rows.values()].find((row) =>
      row.email === email && row.eventCode === eventCode
    );
  }

  private update(id: string, patch: Partial<Certificate>): Promise<void> {
    const row = this.rows.get(id);
    if (row === undefined) {
      return Promise.reject(new Error("Unknown certificate"));
    }
    this.rows.set(id, { ...row, ...patch });
    return Promise.resolve();
  }
}
