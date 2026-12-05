import { createClient } from "../../deps.ts";
import type { Database } from "../../database.types.ts";
import type {
  Certificate,
  CertificateStatus,
} from "../../domain/certificate.ts";
import type { Certificates } from "../../ports/certificates.ts";

type Row =
  Database["public"]["Tables"]["eccia_masterclass_certificados"]["Row"];

const COLUMNS =
  "id,masterclass_codigo,correo,nombre_completo,registration_id,codigo_certificado,validation_url,nextcloud_path,certificate_status,certificate_rendering_started_at,certificate_attempts,certificate_error";

const STATUSES: ReadonlySet<string> = new Set<CertificateStatus>([
  "pending",
  "rendering",
  "uploaded",
  "emailed",
  "failed",
  "external",
]);

const isStatus = (value: string): value is CertificateStatus =>
  STATUSES.has(value);

const certificateFromRow = (
  row: Pick<
    Row,
    | "id"
    | "masterclass_codigo"
    | "correo"
    | "nombre_completo"
    | "registration_id"
    | "codigo_certificado"
    | "validation_url"
    | "nextcloud_path"
    | "certificate_status"
    | "certificate_rendering_started_at"
    | "certificate_attempts"
    | "certificate_error"
  >,
): Certificate => {
  if (!isStatus(row.certificate_status)) {
    throw new Error("Certificate repository returned an unknown status");
  }
  return {
    id: row.id,
    eventCode: row.masterclass_codigo,
    email: row.correo,
    name: row.nombre_completo,
    registrationId: row.registration_id,
    code: row.codigo_certificado,
    validationUrl: row.validation_url,
    storagePath: row.nextcloud_path,
    status: row.certificate_status,
    renderingStartedAt: row.certificate_rendering_started_at === null
      ? null
      : new Date(row.certificate_rendering_started_at),
    attempts: row.certificate_attempts,
    error: row.certificate_error,
  };
};

const UNAVAILABLE = "Certificate repository unavailable";
const UNIQUE_VIOLATION = "23505";

export const createSupabaseCertificates = (config: {
  readonly url: string;
  readonly serviceRoleKey: string;
}): Certificates => {
  // A dedicated server client never adopts a browser/user session.
  const client = createClient<Database>(config.url, config.serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
  const table = () => client.from("eccia_masterclass_certificados");
  const find = async (
    email: string,
    eventCode: string,
  ): Promise<Certificate | null> => {
    const { data, error } = await table().select(COLUMNS)
      .eq("correo", email).eq("masterclass_codigo", eventCode).maybeSingle();
    if (error !== null) throw new Error(UNAVAILABLE);
    return data === null ? null : certificateFromRow(data);
  };
  const update = async (
    id: string,
    patch: Database["public"]["Tables"]["eccia_masterclass_certificados"][
      "Update"
    ],
  ): Promise<void> => {
    const { error } = await table().update(patch).eq("id", id);
    if (error !== null) throw new Error(UNAVAILABLE);
  };
  return {
    find,
    create: async (input) => {
      const { data, error } = await table().insert({
        nombre_completo: input.name,
        correo: input.email,
        masterclass_codigo: input.eventCode,
        registration_id: input.registrationId,
        codigo_certificado: input.code,
        validation_url: input.validationUrl,
        certificate_status: "rendering",
        certificate_rendering_started_at: input.startedAt.toISOString(),
        certificate_attempts: 1,
        certificate_error: null,
      }).select(COLUMNS).single();
      if (error === null) {
        return { created: true, certificate: certificateFromRow(data) };
      }
      if (error.code !== UNIQUE_VIOLATION) throw new Error(UNAVAILABLE);
      // Another request inserted (email, event) first: its row is the answer.
      // A conflict with no such row is a code collision, which stays an error.
      const existing = await find(input.email, input.eventCode);
      if (existing === null) throw new Error(UNAVAILABLE);
      return { created: false, certificate: existing };
    },
    restart: async (current, input) => {
      // Compare-and-set on (status, attempts): two requests that read the same
      // stale or failed row cannot both start rendering it.
      const { data, error } = await table().update({
        nombre_completo: input.name,
        registration_id: input.registrationId,
        codigo_certificado: current.code ?? input.code,
        validation_url: current.validationUrl ?? input.validationUrl,
        certificate_status: "rendering",
        certificate_rendering_started_at: input.startedAt.toISOString(),
        certificate_attempts: current.attempts + 1,
        certificate_error: null,
      }).eq("id", current.id).eq("certificate_status", current.status)
        .eq("certificate_attempts", current.attempts)
        .select(COLUMNS).maybeSingle();
      if (error !== null) throw new Error(UNAVAILABLE);
      return data === null ? null : certificateFromRow(data);
    },
    markUploaded: (id, upload) =>
      update(id, {
        nextcloud_path: upload.storagePath,
        public_certificate_url: upload.downloadUrl,
        certificate_generated_at: upload.at.toISOString(),
        certificate_uploaded_at: upload.at.toISOString(),
        certificate_status: "uploaded",
      }),
    markEmailed: (id, delivery) =>
      update(id, {
        certificate_resend_email_id: delivery.emailId,
        certificate_emailed_at: delivery.at.toISOString(),
        certificate_status: "emailed",
        certificate_error: null,
      }),
    markEmailDelayed: (id, error) => update(id, { certificate_error: error }),
    markFailed: (id, error) =>
      update(id, { certificate_status: "failed", certificate_error: error }),
    countIssued: async (eventCode) => {
      const { count, error } = await table().select("id", {
        count: "exact",
        head: true,
      }).eq("masterclass_codigo", eventCode)
        .in("certificate_status", ["uploaded", "emailed", "external"]);
      if (error !== null || count === null) throw new Error(UNAVAILABLE);
      return count;
    },
  };
};
