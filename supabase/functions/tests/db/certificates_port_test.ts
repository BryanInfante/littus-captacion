import { assertEquals, assertRejects, postgres } from "../dev_deps.ts";
import { localServiceRoleKey } from "../fixtures/localStack.ts";
import type { Certificate } from "../../_shared/domain/certificate.ts";
import type { Certificates } from "../../_shared/ports/certificates.ts";
import { MemoryCertificates } from "../../_shared/adapters/memory/certificates.ts";
import { createSupabaseCertificates } from "../../_shared/adapters/supabase/certificates.ts";

// Fixed local destinations, never an environment-supplied project or key.
const LOCAL_DATABASE_URL =
  "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const LOCAL_API_URL = "http://127.0.0.1:54321";

type Fixture = {
  certificates: Certificates;
  eventCode: string;
  registrationId: string;
  // Writes a row the way it exists today: issued outside this system.
  seedExternal: (email: string, code: string) => Promise<void>;
  cleanup: () => Promise<void>;
};

const fixture = async (adapter: "memory" | "supabase"): Promise<Fixture> => {
  const eventCode = `certificate-contract-${crypto.randomUUID()}`;
  if (adapter === "memory") {
    const certificates = new MemoryCertificates();
    return {
      certificates,
      eventCode,
      registrationId: crypto.randomUUID(),
      seedExternal: (email, code) => {
        certificates.seed({
          id: crypto.randomUUID(),
          eventCode,
          email,
          name: "External Person",
          registrationId: null,
          code,
          validationUrl: null,
          storagePath: null,
          status: "external",
          renderingStartedAt: null,
          attempts: 0,
          error: null,
        });
        return Promise.resolve();
      },
      cleanup: () => Promise.resolve(),
    };
  }
  const sql = postgres(LOCAL_DATABASE_URL, { max: 1, onnotice: () => {} });
  const cleanup = async () => {
    try {
      await sql`delete from public.eccia_masterclass_certificados where masterclass_codigo = ${eventCode}`;
      await sql`delete from public.eccia_taller_inscripciones where taller_codigo = ${eventCode}`;
      await sql`delete from public.eccia_eventos where masterclass_codigo = ${eventCode}`;
    } finally {
      await sql.end();
    }
  };
  try {
    await sql`
      insert into public.eccia_eventos
        (masterclass_codigo, event_title, codigo_prefijo, activo)
      values (${eventCode}, 'Certificate contract fixture', 'ECCIA-TEST-', true)
    `;
    const [registration] = await sql<{ id: string }[]>`
      insert into public.eccia_taller_inscripciones (nombre, correo, taller_codigo)
      values ('Contract Person', 'contract@example.invalid', ${eventCode})
      returning id
    `;
    return {
      certificates: createSupabaseCertificates({
        url: LOCAL_API_URL,
        serviceRoleKey: await localServiceRoleKey(),
      }),
      eventCode,
      registrationId: registration.id,
      seedExternal: async (email, code) => {
        await sql`
          insert into public.eccia_masterclass_certificados
            (nombre_completo, correo, masterclass_codigo, codigo_certificado,
             certificate_status)
          values ('External Person', ${email}, ${eventCode}, ${code}, 'external')
        `;
      },
      cleanup,
    };
  } catch (error) {
    await cleanup();
    throw error;
  }
};

const STARTED = new Date("2026-12-04T15:00:00.000Z");
const LATER = new Date("2026-12-04T15:05:00.000Z");

// The exact same assertions exercise both implementations: unique-conflict
// recovery and compare-and-set belong to the adapter, not just the use case.
for (const adapter of ["memory", "supabase"] as const) {
  Deno.test(`Certificates port contract: ${adapter}`, async (t) => {
    const { certificates, eventCode, registrationId, seedExternal, cleanup } =
      await fixture(adapter);
    const email = "contract@example.invalid";
    const newRow = {
      eventCode,
      email,
      name: "Contract Person",
      registrationId,
      code: "ECCIA-TEST-0A1B2C3D",
      validationUrl:
        "https://site.example.invalid/validar-certificado.html?code=ECCIA-TEST-0A1B2C3D",
      startedAt: STARTED,
    };
    let created: Certificate;
    try {
      await t.step("find returns null before any claim", async () => {
        assertEquals(await certificates.find(email, eventCode), null);
      });
      await t.step("create inserts a rendering row", async () => {
        const result = await certificates.create(newRow);
        assertEquals(result.created, true);
        created = result.certificate;
        assertEquals(typeof created.id, "string");
        assertEquals({ ...created, id: "" }, {
          id: "",
          eventCode,
          email,
          name: "Contract Person",
          registrationId,
          code: "ECCIA-TEST-0A1B2C3D",
          validationUrl: newRow.validationUrl,
          storagePath: null,
          status: "rendering",
          renderingStartedAt: STARTED,
          attempts: 1,
          error: null,
        });
        assertEquals(await certificates.find(email, eventCode), created);
      });
      await t.step(
        "a unique (email, event) conflict returns the existing row",
        async () => {
          const result = await certificates.create({
            ...newRow,
            code: "ECCIA-TEST-FFFFFFFF",
            name: "Someone Else",
          });
          assertEquals(result, { created: false, certificate: created });
        },
      );
      await t.step(
        "a code collision on another person is not hidden as a conflict",
        async () => {
          await assertRejects(() =>
            certificates.create({
              ...newRow,
              email: "other@example.invalid",
            })
          );
        },
      );
      await t.step(
        "restart moves the row back to rendering only if it is still as read",
        async () => {
          await certificates.markFailed(
            created.id,
            "Certificate generation failed",
          );
          const failed = await certificates.find(email, eventCode);
          assertEquals(failed?.status, "failed");
          assertEquals(failed?.error, "Certificate generation failed");
          if (failed === null) throw new Error("Expected the failed row");

          const restarted = await certificates.restart(failed, {
            name: "Renamed Person",
            registrationId,
            code: "ECCIA-TEST-11111111",
            validationUrl: "https://other.example.invalid/",
            startedAt: LATER,
          });
          // The stored code and validation URL are kept: they are already public.
          assertEquals(restarted, {
            ...failed,
            name: "Renamed Person",
            status: "rendering",
            renderingStartedAt: LATER,
            attempts: 2,
            error: null,
          });

          // A second request holding the stale read loses the race.
          assertEquals(
            await certificates.restart(failed, {
              name: "Late Person",
              registrationId,
              code: "ECCIA-TEST-22222222",
              validationUrl: "https://other.example.invalid/",
              startedAt: LATER,
            }),
            null,
          );
          assertEquals(
            (await certificates.find(email, eventCode))?.name,
            "Renamed Person",
          );
        },
      );
      await t.step(
        "markUploaded then markEmailed record the delivery steps",
        async () => {
          await certificates.markUploaded(created.id, {
            storagePath:
              `Root/certificados/${eventCode}/2026/ECCIA-TEST-0A1B2C3D.pdf`,
            downloadUrl:
              "https://project.example.invalid/functions/v1/download-certificate?code=ECCIA-TEST-0A1B2C3D",
            at: LATER,
          });
          const uploaded = await certificates.find(email, eventCode);
          assertEquals(uploaded?.status, "uploaded");
          assertEquals(
            uploaded?.storagePath,
            `Root/certificados/${eventCode}/2026/ECCIA-TEST-0A1B2C3D.pdf`,
          );
          await certificates.markEmailDelayed(
            created.id,
            "MAIL_DELIVERY_FAILED",
          );
          const delayed = await certificates.find(email, eventCode);
          assertEquals([delayed?.status, delayed?.error], [
            "uploaded",
            "MAIL_DELIVERY_FAILED",
          ]);
          await certificates.markEmailed(created.id, {
            emailId: "email-1",
            at: LATER,
          });
          const emailed = await certificates.find(email, eventCode);
          assertEquals([emailed?.status, emailed?.error], ["emailed", null]);
          // A failed resend of a delivered row keeps its status and records
          // why; the next successful send clears it again.
          await certificates.markEmailDelayed(
            created.id,
            "MAIL_DELIVERY_FAILED",
          );
          const resendFailed = await certificates.find(email, eventCode);
          assertEquals([resendFailed?.status, resendFailed?.error], [
            "emailed",
            "MAIL_DELIVERY_FAILED",
          ]);
          await certificates.markEmailed(created.id, {
            emailId: "email-2",
            at: LATER,
          });
          const resent = await certificates.find(email, eventCode);
          assertEquals([resent?.status, resent?.error], ["emailed", null]);
        },
      );
      await t.step(
        "countIssued counts only the event's certificates that exist for someone",
        async () => {
          // One emailed row so far; failed and rendering rows never count.
          assertEquals(await certificates.countIssued(eventCode), 1);
          await certificates.create({
            ...newRow,
            email: "rendering@example.invalid",
            code: "ECCIA-TEST-33333333",
          });
          assertEquals(await certificates.countIssued(eventCode), 1);
          const rendering = await certificates.find(
            "rendering@example.invalid",
            eventCode,
          );
          await certificates.markFailed(rendering!.id, "Failed");
          assertEquals(await certificates.countIssued(eventCode), 1);
          await certificates.markUploaded(rendering!.id, {
            storagePath: `Root/certificados/${eventCode}/2026/x.pdf`,
            downloadUrl: "https://project.example.invalid/download",
            at: LATER,
          });
          assertEquals(await certificates.countIssued(eventCode), 2);
          // The scope is the event: another event's rows are not counted.
          assertEquals(
            await certificates.countIssued(`other-${eventCode}`),
            0,
          );
        },
      );
      await t.step(
        "rows issued outside the system keep their shape",
        async () => {
          await seedExternal("external@example.invalid", "ECCIA-TEST-EEEEEEEE");
          assertEquals(
            await certificates.find("external@example.invalid", eventCode),
            {
              id:
                (await certificates.find("external@example.invalid", eventCode))
                  ?.id ?? "",
              eventCode,
              email: "external@example.invalid",
              name: "External Person",
              registrationId: null,
              code: "ECCIA-TEST-EEEEEEEE",
              validationUrl: null,
              storagePath: null,
              status: "external",
              renderingStartedAt: null,
              attempts: 0,
              error: null,
            },
          );
          // Rows issued elsewhere count as issued too.
          assertEquals(await certificates.countIssued(eventCode), 3);
        },
      );
    } finally {
      await cleanup();
    }
  });
}
