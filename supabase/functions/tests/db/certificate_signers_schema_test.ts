import { assertEquals, assertRejects, postgres } from "../dev_deps.ts";

const LOCAL_DATABASE_URL =
  "postgresql://postgres:postgres@127.0.0.1:54322/postgres";

// Every case runs in a transaction that is rolled back, so nothing persists.
const rollback = new Error("rollback fixture");

type Sql = postgres.TransactionSql;

const inTransaction = async (body: (tx: Sql) => Promise<void>) => {
  const sql = postgres(LOCAL_DATABASE_URL, { max: 1, onnotice: () => {} });
  try {
    await assertRejects(
      () =>
        sql.begin(async (tx) => {
          await body(tx);
          throw rollback;
        }),
      Error,
      "rollback fixture",
    );
  } finally {
    await sql.end();
  }
};

// A failing statement aborts the transaction, so each rejection is probed in a
// savepoint and the rest of the case keeps using the same transaction.
const rejects = async (
  tx: Sql,
  statement: () => Promise<unknown>,
  code: string,
) => {
  try {
    await tx.savepoint(statement);
  } catch (error) {
    assertEquals((error as { code?: string }).code, code);
    return;
  }
  throw new Error(`Expected SQLSTATE ${code}`);
};

const CHECK_VIOLATION = "23514";
const UNIQUE_VIOLATION = "23505";
const FOREIGN_KEY_VIOLATION = "23503";

const insertEvent = async (tx: Sql, code = "schema-fixture") => {
  await tx`
    insert into public.eccia_eventos
      (masterclass_codigo, event_title, codigo_prefijo, activo)
    values (${code}, 'Schema fixture', 'ECCIA-TEST-', true)
  `;
  return code;
};

const insertSigner = async (
  tx: Sql,
  path = "firmas/schema-fixture.png",
  name = "Ana Perez",
  role = "Directora tecnica",
) => {
  const [row] = await tx<{ id: string }[]>`
    insert into public.eccia_firmantes (nombre, cargo, firma_ruta)
    values (${name}, ${role}, ${path})
    returning id
  `;
  return row.id;
};

Deno.test("certificate signers schema", async (t) => {
  await t.step(
    "orden outside 1..2 is rejected",
    () =>
      inTransaction(async (tx) => {
        const event = await insertEvent(tx);
        const signer = await insertSigner(tx);
        for (const order of [0, 3]) {
          await rejects(
            tx,
            () =>
              tx`insert into public.eccia_evento_firmantes
                 (masterclass_codigo, firmante_id, orden)
               values (${event}, ${signer}, ${order})`,
            CHECK_VIOLATION,
          );
        }
      }),
  );

  await t.step(
    "a duplicate (event, orden) is rejected",
    () =>
      inTransaction(async (tx) => {
        const event = await insertEvent(tx);
        const one = await insertSigner(tx, "firmas/one.png");
        const two = await insertSigner(tx, "firmas/two.png");
        await tx`insert into public.eccia_evento_firmantes
                 (masterclass_codigo, firmante_id, orden)
               values (${event}, ${one}, 1)`;
        await rejects(
          tx,
          () =>
            tx`insert into public.eccia_evento_firmantes
               (masterclass_codigo, firmante_id, orden)
             values (${event}, ${two}, 1)`,
          UNIQUE_VIOLATION,
        );
      }),
  );

  await t.step(
    "the same signer twice in one event is rejected",
    () =>
      inTransaction(async (tx) => {
        const event = await insertEvent(tx);
        const signer = await insertSigner(tx);
        await tx`insert into public.eccia_evento_firmantes
                 (masterclass_codigo, firmante_id, orden)
               values (${event}, ${signer}, 1)`;
        await rejects(
          tx,
          () =>
            tx`insert into public.eccia_evento_firmantes
               (masterclass_codigo, firmante_id, orden)
             values (${event}, ${signer}, 2)`,
          UNIQUE_VIOLATION,
        );
      }),
  );

  await t.step(
    "a bad firma_ruta is rejected",
    () =>
      inTransaction(async (tx) => {
        for (
          const path of [
            "firma.png",
            "firmas/a b.png",
            "firmas/a.jpg",
            "firmas/sub/a.png",
            "firmas/.png",
            "otras/a.png",
          ]
        ) {
          await rejects(tx, () => insertSigner(tx, path), CHECK_VIOLATION);
        }
      }),
  );

  await t.step(
    "a duplicate firma_ruta is rejected",
    () =>
      inTransaction(async (tx) => {
        await insertSigner(tx, "firmas/same.png");
        await rejects(
          tx,
          () => insertSigner(tx, "firmas/same.png", "Luis Mora"),
          UNIQUE_VIOLATION,
        );
      }),
  );

  await t.step(
    "nombre and cargo are trimmed and 1 to 60 characters",
    () =>
      inTransaction(async (tx) => {
        const bad = [" Ana", "Ana ", "", " ", "a".repeat(61)];
        for (const value of bad) {
          await rejects(
            tx,
            () => insertSigner(tx, "firmas/name.png", value),
            CHECK_VIOLATION,
          );
          await rejects(
            tx,
            () => insertSigner(tx, "firmas/role.png", "Ana", value),
            CHECK_VIOLATION,
          );
        }
        await insertSigner(tx, "firmas/ok.png", "a".repeat(60), "b");
      }),
  );

  await t.step(
    "deleting an event cascades its links",
    () =>
      inTransaction(async (tx) => {
        const event = await insertEvent(tx);
        const signer = await insertSigner(tx);
        await tx`insert into public.eccia_evento_firmantes
                 (masterclass_codigo, firmante_id, orden)
               values (${event}, ${signer}, 1)`;
        await tx`delete from public.eccia_eventos where masterclass_codigo = ${event}`;
        const links = await tx`select 1 from public.eccia_evento_firmantes
                             where masterclass_codigo = ${event}`;
        assertEquals(links.length, 0);
        const kept = await tx`select 1 from public.eccia_firmantes
                            where id = ${signer}`;
        assertEquals(kept.length, 1);
      }),
  );

  await t.step(
    "deleting a linked signer is restricted",
    () =>
      inTransaction(async (tx) => {
        const event = await insertEvent(tx);
        const signer = await insertSigner(tx);
        await tx`insert into public.eccia_evento_firmantes
                 (masterclass_codigo, firmante_id, orden)
               values (${event}, ${signer}, 1)`;
        await rejects(
          tx,
          () => tx`delete from public.eccia_firmantes where id = ${signer}`,
          FOREIGN_KEY_VIOLATION,
        );
      }),
  );
});
