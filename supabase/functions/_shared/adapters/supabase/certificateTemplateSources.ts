import { createClient } from "../../deps.ts";
import type { Database } from "../../database.types.ts";
import type { CertificateTemplateSource } from "../../domain/certificateTemplate.ts";
import type { CertificateTemplateSources } from "../../ports/certificateTemplateSources.ts";

type EventRow = Database["public"]["Tables"]["eccia_eventos"]["Row"];
type SignerRow = Database["public"]["Tables"]["eccia_firmantes"]["Row"];

// The event row and its signers in one query; PostgREST embeds the link rows
// and, through them, the signer rows.
const SELECT =
  "masterclass_codigo,event_title_linea_1,event_title_linea_2,descripcion,duracion,fecha_texto,eccia_evento_firmantes(orden,eccia_firmantes(nombre,cargo,firma_ruta))";

type Row =
  & Pick<
    EventRow,
    | "masterclass_codigo"
    | "event_title_linea_1"
    | "event_title_linea_2"
    | "descripcion"
    | "duracion"
    | "fecha_texto"
  >
  & {
    eccia_evento_firmantes: readonly {
      orden: number;
      eccia_firmantes:
        | Pick<SignerRow, "nombre" | "cargo" | "firma_ruta">
        | null;
    }[];
  };

const UNAVAILABLE = "Certificate template source unavailable";

const sourceFromRow = (row: Row): CertificateTemplateSource => ({
  eventCode: row.masterclass_codigo,
  titleLine1: row.event_title_linea_1,
  titleLine2: row.event_title_linea_2,
  description: row.descripcion,
  durationText: row.duracion,
  dateText: row.fecha_texto,
  signers: [...row.eccia_evento_firmantes]
    .sort((a, b) => a.orden - b.orden)
    .map((link) => {
      // The link's foreign key guarantees the signer; a null is a broken read.
      if (link.eccia_firmantes === null) throw new Error(UNAVAILABLE);
      return {
        name: link.eccia_firmantes.nombre,
        role: link.eccia_firmantes.cargo,
        signaturePath: link.eccia_firmantes.firma_ruta,
      };
    }),
});

export const createSupabaseCertificateTemplateSources = (config: {
  readonly url: string;
  readonly serviceRoleKey: string;
}): CertificateTemplateSources => {
  // A dedicated server client never adopts a browser/user session.
  const client = createClient<Database>(config.url, config.serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
  return {
    find: async (eventCode) => {
      const { data, error } = await client.from("eccia_eventos")
        .select(SELECT).eq("masterclass_codigo", eventCode)
        .order("orden", {
          referencedTable: "eccia_evento_firmantes",
          ascending: true,
        })
        .maybeSingle();
      if (error !== null) throw new Error(UNAVAILABLE);
      return data === null ? null : sourceFromRow(data as unknown as Row);
    },
  };
};
