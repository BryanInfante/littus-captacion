import { assertEquals } from "../dev_deps.ts";
import { createHandler } from "../../operator/index.ts";
import { createLogger, type LogEntry } from "../../_shared/log.ts";
import { DomainError } from "../../_shared/domain/errors.ts";
import { EVENT_CODE } from "../fixtures/certificate.ts";
import {
  templateSource,
  templateWorld,
} from "../fixtures/certificateTemplate.ts";

const SECRET = "operator-secret-fixture-ñ";
const ROUTE =
  "https://edge.example.invalid/functions/v1/operator/certificate-templates";
const PHRASE = `PUBLICAR PLANTILLA ${EVENT_CODE}`;
const TEMPLATE_PATH = `plantillas/${EVENT_CODE}.pdf`;

const post = (
  body: unknown = { event_code: EVENT_CODE },
  options: { secret?: string | null; url?: string; method?: string } = {},
) => {
  const headers = new Headers({ "content-type": "application/json" });
  const secret = options.secret === undefined ? SECRET : options.secret;
  if (secret !== null) headers.set("x-eccia-operator-secret", secret);
  return new Request(options.url ?? ROUTE, {
    method: options.method ?? "POST",
    headers,
    body: options.method === "GET"
      ? undefined
      : typeof body === "string"
      ? body
      : JSON.stringify(body),
  });
};

const setup = async (
  options: {
    world?: Parameters<typeof templateWorld>[0];
    secret?: () => string;
  } = {},
) => {
  const world = await templateWorld(options.world);
  const entries: LogEntry[] = [];
  const handler = createHandler({
    ...world.dependencies,
    operatorSecret: options.secret ?? (() => SECRET),
    logger: createLogger((entry) => entries.push(entry)),
    requestId: () => "request-fixture-001",
  });
  return { world, handler, entries };
};

Deno.test("preview answers 200 application/pdf with the three headers and writes nothing", async () => {
  const { handler, world } = await setup();
  const response = await handler(post());
  assertEquals(response.status, 200);
  assertEquals(response.headers.get("content-type"), "application/pdf");
  assertEquals(response.headers.get("x-template-exists"), "false");
  assertEquals(response.headers.get("x-issued-certificates"), "0");
  assertEquals(response.headers.get("x-approval-phrase"), PHRASE);
  assertEquals(response.headers.get("x-request-id"), "request-fixture-001");
  assertEquals(
    new TextDecoder().decode(await response.arrayBuffer()),
    "%PDF-memory MUESTRA Nombre Apellido de Ejemplo",
  );
  assertEquals(world.files.files.has(TEMPLATE_PATH), false);
});

Deno.test("the preview headers report an existing template", async () => {
  const { handler } = await setup({ world: { existingTemplate: true } });
  const response = await handler(
    post({ event_code: EVENT_CODE, mode: "preview" }),
  );
  assertEquals(response.headers.get("x-template-exists"), "true");
});

Deno.test("publish answers 200 JSON and stores the template", async () => {
  const { handler, world } = await setup();
  const response = await handler(post({
    event_code: EVENT_CODE,
    mode: "publish",
    approval_phrase: PHRASE,
  }));
  assertEquals(response.status, 200);
  assertEquals(response.headers.get("content-type")?.includes("json"), true);
  assertEquals(await response.json(), {
    status: "published",
    event_code: EVENT_CODE,
    replaced: false,
    issued_certificates: 0,
  });
  assertEquals(
    world.files.files.get(TEMPLATE_PATH)?.contentType,
    "application/pdf",
  );
});

Deno.test("publish replaces an existing template only with replace true", async () => {
  const { handler, world } = await setup({ world: { existingTemplate: true } });
  const body = {
    event_code: EVENT_CODE,
    mode: "publish",
    approval_phrase: PHRASE,
  };
  const refused = await handler(post(body));
  assertEquals(refused.status, 409);
  assertEquals(await refused.json(), { error: "TEMPLATE_ALREADY_EXISTS" });
  assertEquals(
    new TextDecoder().decode(world.files.files.get(TEMPLATE_PATH)!.bytes),
    "%PDF-old",
  );
  const replaced = await handler(post({ ...body, replace: true }));
  assertEquals(replaced.status, 200);
  assertEquals((await replaced.json()).replaced, true);
});

Deno.test("a wrong approval phrase is 403 and writes nothing", async () => {
  const { handler, world } = await setup();
  const response = await handler(post({
    event_code: EVENT_CODE,
    mode: "publish",
    approval_phrase: "publicar",
  }));
  assertEquals(response.status, 403);
  assertEquals(await response.json(), { error: "APPROVAL_REQUIRED" });
  assertEquals(world.files.files.has(TEMPLATE_PATH), false);
  assertEquals(world.builder.builds.length, 0);
});

Deno.test("incomplete event content is 422 with its fields", async () => {
  const { handler } = await setup({
    world: { source: templateSource({ description: null, signers: [] }) },
  });
  const response = await handler(post());
  assertEquals(response.status, 422);
  assertEquals(await response.json(), {
    error: "TEMPLATE_CONTENT_INCOMPLETE",
    fields: ["description", "signers"],
  });
});

Deno.test("a builder overflow is 422 with its fields and a storage failure is 502", async () => {
  const overflow = await setup();
  overflow.world.builder.fail = new DomainError("TEMPLATE_TEXT_OVERFLOW", [
    "description",
  ]);
  const first = await overflow.handler(post());
  assertEquals(first.status, 422);
  assertEquals(await first.json(), {
    error: "TEMPLATE_TEXT_OVERFLOW",
    fields: ["description"],
  });
  const storage = await setup();
  storage.world.files.failRead = true;
  const second = await storage.handler(post());
  assertEquals(second.status, 502);
  assertEquals(await second.json(), {
    error: "TEMPLATE_GENERATION_FAILED",
    fields: ["signatures"],
  });
});

Deno.test("an unknown event is 404", async () => {
  const { handler } = await setup({ world: { source: null } });
  const response = await handler(post());
  assertEquals(response.status, 404);
  assertEquals(await response.json(), { error: "EVENT_NOT_FOUND" });
});

Deno.test("without a configured secret the route is 503 and the body is not read", async () => {
  for (const configured of ["", "   "]) {
    const { handler, world } = await setup({ secret: () => configured });
    const incoming = post();
    const response = await handler(incoming);
    assertEquals(response.status, 503);
    assertEquals(await response.json(), { error: "SERVICE_UNAVAILABLE" });
    assertEquals(incoming.bodyUsed, false);
    assertEquals(world.sources.lookups, []);
  }
  const { handler } = await setup({
    secret: () => {
      throw new Error("missing");
    },
  });
  assertEquals((await handler(post())).status, 503);
});

Deno.test("a missing or wrong secret is 401 before any work", async () => {
  for (
    const secret of [null, "", "   ", "wrong", SECRET + "x", SECRET.slice(1)]
  ) {
    const { handler, world, entries } = await setup();
    const incoming = post(undefined, { secret });
    const response = await handler(incoming);
    assertEquals(response.status, 401);
    assertEquals(await response.json(), { error: "UNAUTHORIZED" });
    assertEquals(incoming.bodyUsed, false);
    assertEquals(world.sources.lookups, []);
    assertEquals(entries.length, 1);
  }
});

Deno.test("invalid bodies are 400", async () => {
  const bodies: unknown[] = [
    "{not json",
    "[]",
    "null",
    {},
    { event_code: "" },
    { event_code: "   " },
    { event_code: 7 },
    { event_code: EVENT_CODE, mode: "delete" },
    { event_code: EVENT_CODE, mode: 3 },
    { event_code: EVENT_CODE, mode: "publish" },
    { event_code: EVENT_CODE, mode: "publish", approval_phrase: 4 },
    {
      event_code: EVENT_CODE,
      mode: "publish",
      approval_phrase: PHRASE,
      replace: "yes",
    },
    { event_code: EVENT_CODE, mode: "preview", replace: 1 },
  ];
  for (const body of bodies) {
    const { handler, world } = await setup();
    const response = await handler(post(body));
    assertEquals(response.status, 400, JSON.stringify(body));
    assertEquals(await response.json(), { error: "INVALID_INPUT" });
    assertEquals(world.files.files.has(TEMPLATE_PATH), false);
  }
});

Deno.test("a body that is not JSON or is too large is rejected", async () => {
  const { handler } = await setup();
  const wrongType = new Request(ROUTE, {
    method: "POST",
    headers: {
      "content-type": "text/plain",
      "x-eccia-operator-secret": SECRET,
    },
    body: JSON.stringify({ event_code: EVENT_CODE }),
  });
  assertEquals((await handler(wrongType)).status, 400);
  const large = await handler(
    post({ event_code: EVENT_CODE, approval_phrase: "x".repeat(10_000) }),
  );
  assertEquals(large.status, 413);
});

Deno.test("both runtime paths reach the route", async () => {
  for (
    const url of [
      "https://edge.example.invalid/functions/v1/operator/certificate-templates",
      "https://edge.example.invalid/operator/certificate-templates",
    ]
  ) {
    const { handler } = await setup();
    assertEquals((await handler(post(undefined, { url }))).status, 200);
  }
});

Deno.test("an unknown route is 404 and other methods are 405 with allow POST", async () => {
  const { handler } = await setup();
  const missing = await handler(
    post(undefined, { url: "https://edge.example.invalid/operator/other" }),
  );
  assertEquals(missing.status, 404);
  assertEquals(await missing.json(), { error: "NOT_FOUND" });
  for (const method of ["GET", "PUT", "DELETE", "OPTIONS"]) {
    const response = await handler(post(undefined, { method }));
    assertEquals(response.status, 405, method);
    assertEquals(response.headers.get("allow"), "POST");
    assertEquals(await response.json(), { error: "METHOD_NOT_ALLOWED" });
  }
});

Deno.test("no response carries CORS headers, even for a browser origin", async () => {
  const { handler } = await setup();
  const requests = [
    post(),
    post(undefined, { secret: null }),
    post(undefined, { method: "OPTIONS" }),
    post(undefined, { url: "https://edge.example.invalid/operator/other" }),
  ];
  for (const incoming of requests) {
    incoming.headers.set("origin", "https://site.example.invalid");
    const response = await handler(incoming);
    assertEquals(
      [...response.headers.keys()].filter((name) =>
        name.startsWith("access-control-")
      ),
      [],
    );
  }
});

Deno.test("only the status and the method are logged", async () => {
  const { handler, entries } = await setup();
  await handler(post({
    event_code: EVENT_CODE,
    mode: "publish",
    approval_phrase: "secret phrase attempt",
  }));
  await handler(post());
  assertEquals(entries, [
    {
      requestId: "request-fixture-001",
      event: "request.failed",
      status: 403,
      method: "POST",
    },
    {
      requestId: "request-fixture-001",
      event: "request.completed",
      status: 200,
      method: "POST",
    },
  ]);
  const logged = JSON.stringify(entries);
  for (const forbidden of [EVENT_CODE, SECRET, "phrase", "Ana", "firmas"]) {
    assertEquals(logged.includes(forbidden), false);
  }
});
