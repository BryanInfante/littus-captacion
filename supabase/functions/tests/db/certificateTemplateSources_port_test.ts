import { assertEquals, postgres } from "../dev_deps.ts";
import { localServiceRoleKey } from "../fixtures/localStack.ts";
import type { CertificateTemplateSource } from "../../_shared/domain/certificateTemplate.ts";
import type { CertificateTemplateSources } from "../../_shared/ports/certificateTemplateSources.ts";
import { MemoryCertificateTemplateSources } from "../../_shared/adapters/memory/certificateTemplateSources.ts";
import { createSupabaseCertificateTemplateSources } from "../../_shared/adapters/supabase/certificateTemplateSources.ts";

// Fixed local destinations, never an environment-supplied project or key.
const LOCAL_DATABASE_URL =
  "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const LOCAL_API_URL = "http://127.0.0.1:54321";

type SignerSeed = {
  readonly name: string;
  readonly role: string;
  readonly signaturePath: string;
};

type Fixture = {
  sources: CertificateTemplateSources;
  eventCode: string;
  // Stores the event row and its signers, linking them in the given order.
  seed: (
    event: Omit<CertificateTemplateSource, "eventCode" | "signers">,
    signers: readonly { signer: SignerSeed; order: number }[],
  ) => Promise<void>;
  cleanup: () => Promise<void>;
};

const fixture = async (adapter: "memory" | "supabase"): Promise<Fixture> => {
  const eventCode = `template-contract-${crypto.randomUUID()}`;
  if (adapter === "memory") {
    const stored = new Map<string, CertificateTemplateSource>();
    return {
      // The memory adapter reads a seeded snapshot: seeding rebuilds it.
      sources: {
        find: (code) =>
          new MemoryCertificateTemplateSources([...stored.values()]).find(code),
      },
      eventCode,
      seed: (event, signers) => {
        stored.set(eventCode, {
          eventCode,
          ...event,
          signers: [...signers].sort((a, b) => a.order - b.order)
            .map((entry) => entry.signer),
        });
        return Promise.resolve();
      },
      cleanup: () => Promise.resolve(),
    };
  }
  const sql = postgres(LOCAL_DATABASE_URL, { max: 1, onnotice: () => {} });
  const paths: string[] = [];
  const cleanup = async () => {
    try {
      await sql`delete from public.eccia_eventos where masterclass_codigo = ${eventCode}`;
      if (paths.length > 0) {
        await sql`delete from public.eccia_firmantes where firma_ruta in ${
          sql(paths)
        }`;
      }
    } finally {
      await sql.end();
    }
  };
  return {
    sources: createSupabaseCertificateTemplateSources({
      url: LOCAL_API_URL,
      serviceRoleKey: await localServiceRoleKey(),
    }),
    eventCode,
    seed: async (event, signers) => {
      try {
        await sql`
          insert into public.eccia_eventos
            (masterclass_codigo, event_title, codigo_prefijo, activo,
             event_title_linea_1, event_title_linea_2, descripcion, duracion,
             fecha_texto)
          values (${eventCode}, 'Template contract fixture', 'ECCIA-TEST-', true,
                  ${event.titleLine1}, ${event.titleLine2}, ${event.description},
                  ${event.durationText}, ${event.dateText})
        `;
        for (const { signer, order } of signers) {
          // Unique per run so parallel suites never collide on firma_ruta.
          paths.push(signer.signaturePath);
          const [row] = await sql<{ id: string }[]>`
            insert into public.eccia_firmantes (nombre, cargo, firma_ruta)
            values (${signer.name}, ${signer.role}, ${signer.signaturePath})
            returning id
          `;
          await sql`
            insert into public.eccia_evento_firmantes
              (masterclass_codigo, firmante_id, orden)
            values (${eventCode}, ${row.id}, ${order})
          `;
        }
      } catch (error) {
        await cleanup();
        throw error;
      }
    },
    cleanup,
  };
};

const EVENT = {
  titleLine1: "Domina la lectura",
  titleLine2: "del Scan A",
  description: "Webinar sobre la interpretacion de la senal ultrasonica.",
  durationText: "2 horas",
  dateText: "3 de julio de 2026",
};

const NO_TEXT = {
  titleLine1: null,
  titleLine2: null,
  description: null,
  durationText: null,
  dateText: null,
};

const signersFor = () => {
  // Unique per run so concurrent suites never collide on firma_ruta.
  const suffix = crypto.randomUUID().replaceAll("-", "");
  const first: SignerSeed = {
    name: "Ana Perez",
    role: "Directora tecnica",
    signaturePath: `firmas/ana-${suffix}.png`,
  };
  const second: SignerSeed = {
    name: "Luis Mora",
    role: "Instructor",
    signaturePath: `firmas/luis_${suffix}.png`,
  };
  return { first, second };
};

const withFixture = async (
  adapter: "memory" | "supabase",
  body: (fixture: Fixture) => Promise<void>,
): Promise<void> => {
  const current = await fixture(adapter);
  try {
    await body(current);
  } finally {
    await current.cleanup();
  }
};

// The exact same assertions exercise both implementations.
for (const adapter of ["memory", "supabase"] as const) {
  Deno.test(`CertificateTemplateSources port contract: ${adapter}`, async (t) => {
    await t.step(
      "an unknown event returns null",
      () =>
        withFixture(adapter, async ({ sources, eventCode }) => {
          assertEquals(await sources.find(eventCode), null);
        }),
    );
    await t.step(
      "an event without signers has an empty list",
      () =>
        withFixture(adapter, async ({ sources, eventCode, seed }) => {
          await seed(EVENT, []);
          assertEquals(await sources.find(eventCode), {
            eventCode,
            ...EVENT,
            signers: [],
          });
        }),
    );
    await t.step(
      "one signer is returned with mapped fields",
      () =>
        withFixture(adapter, async ({ sources, eventCode, seed }) => {
          const { first } = signersFor();
          await seed(EVENT, [{ signer: first, order: 1 }]);
          assertEquals(await sources.find(eventCode), {
            eventCode,
            ...EVENT,
            signers: [first],
          });
        }),
    );
    await t.step(
      "two signers come back in order, not insert order",
      () =>
        withFixture(adapter, async ({ sources, eventCode, seed }) => {
          const { first, second } = signersFor();
          await seed(EVENT, [
            { signer: second, order: 2 },
            { signer: first, order: 1 },
          ]);
          assertEquals((await sources.find(eventCode))?.signers, [
            first,
            second,
          ]);
        }),
    );
    await t.step(
      "missing text is returned as null",
      () =>
        withFixture(adapter, async ({ sources, eventCode, seed }) => {
          await seed(NO_TEXT, []);
          assertEquals(await sources.find(eventCode), {
            eventCode,
            ...NO_TEXT,
            signers: [],
          });
        }),
    );
  });
}
