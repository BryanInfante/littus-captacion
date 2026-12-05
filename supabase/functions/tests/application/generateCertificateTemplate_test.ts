import { assertEquals, assertRejects } from "../dev_deps.ts";
import { generateCertificateTemplate } from "../../_shared/application/generateCertificateTemplate.ts";
import { DomainError } from "../../_shared/domain/errors.ts";
import { FileStorageUnavailableError } from "../../_shared/ports/fileStorage.ts";
import { EVENT_CODE, SITE } from "../fixtures/certificate.ts";
import {
  SIGNATURE_ONE,
  SIGNATURE_TWO,
  templateSource,
  templateWorld,
} from "../fixtures/certificateTemplate.ts";

const PHRASE = `PUBLICAR PLANTILLA ${EVENT_CODE}`;
const TEMPLATE_PATH = `plantillas/${EVENT_CODE}.pdf`;
const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

const publish = (
  world: Awaited<ReturnType<typeof templateWorld>>,
  overrides: { approvalPhrase?: string; replace?: boolean } = {},
) =>
  generateCertificateTemplate({
    eventCode: EVENT_CODE,
    mode: "publish",
    approvalPhrase: PHRASE,
    replace: false,
    ...overrides,
  }, world.dependencies);

Deno.test("preview stamps the sample name and code and writes nothing", async () => {
  const world = await templateWorld();
  const result = await generateCertificateTemplate(
    { eventCode: EVENT_CODE, mode: "preview" },
    world.dependencies,
  );
  assertEquals(result.kind, "preview");
  if (result.kind !== "preview") return;
  assertEquals(result.templateExists, false);
  assertEquals(result.issuedCertificates, 0);
  assertEquals(result.approvalPhrase, PHRASE);
  assertEquals(world.renderer.renders.length, 1);
  const stamp = world.renderer.renders[0];
  assertEquals(stamp.name, "Nombre Apellido de Ejemplo");
  assertEquals(stamp.code, "MUESTRA");
  assertEquals(
    stamp.validationUrl,
    `${SITE}/validar-certificado.html?code=MUESTRA`,
  );
  assertEquals(text(stamp.templateBytes), `%PDF-built ${EVENT_CODE}`);
  assertEquals(
    text(result.pdf),
    `%PDF-memory MUESTRA Nombre Apellido de Ejemplo`,
  );
  assertEquals(world.files.files.has(TEMPLATE_PATH), false);
});

Deno.test("preview reports an existing template and the certificates already issued", async () => {
  const world = await templateWorld({ existingTemplate: true });
  for (const status of ["uploaded", "emailed", "external", "failed"] as const) {
    world.certificates.seed({
      id: `row-${status}`,
      eventCode: EVENT_CODE,
      email: `${status}@example.invalid`,
      name: "Person",
      registrationId: null,
      code: `ECCIA-UT1-${status}`,
      validationUrl: null,
      storagePath: null,
      status,
      renderingStartedAt: null,
      attempts: 1,
      error: null,
    });
  }
  const result = await generateCertificateTemplate(
    { eventCode: EVENT_CODE, mode: "preview" },
    world.dependencies,
  );
  if (result.kind !== "preview") throw new Error("Expected a preview");
  assertEquals(result.templateExists, true);
  assertEquals(result.issuedCertificates, 3);
  // The stored template is untouched by a preview.
  assertEquals(text(world.files.files.get(TEMPLATE_PATH)!.bytes), "%PDF-old");
});

Deno.test("the builder receives the validated content and the signatures in signer order", async () => {
  const world = await templateWorld({
    source: templateSource({ titleLine1: "  Padded  " }),
  });
  await generateCertificateTemplate(
    { eventCode: EVENT_CODE, mode: "preview" },
    world.dependencies,
  );
  assertEquals(world.builder.builds.length, 1);
  const [build] = world.builder.builds;
  assertEquals(build.content.titleLine1, "Padded");
  assertEquals(build.content.signers.map((signer) => signer.name), [
    "Ana Perez",
    "Luis Mora",
  ]);
  assertEquals(build.signatures, [SIGNATURE_ONE, SIGNATURE_TWO]);
});

Deno.test("publish uploads the unstamped template as application/pdf", async () => {
  const world = await templateWorld();
  const result = await publish(world);
  assertEquals(result, {
    kind: "published",
    templateExists: false,
    replaced: false,
    issuedCertificates: 0,
  });
  const stored = await world.files.read(TEMPLATE_PATH);
  assertEquals(text(stored), `%PDF-built ${EVENT_CODE}`);
  const storedFile = world.files.files.get(TEMPLATE_PATH)!;
  assertEquals(storedFile.contentType, "application/pdf");
  assertEquals(world.renderer.renders.length, 0);
});

Deno.test("concurrent publish without replace keeps the first template", async () => {
  const world = await templateWorld();
  const originalExists = world.files.exists.bind(world.files);
  let existenceChecks = 0;
  let release!: () => void;
  const bothChecked = new Promise<void>((resolve) => release = resolve);
  world.files.exists = async (path) => {
    const exists = await originalExists(path);
    if (path === TEMPLATE_PATH) {
      existenceChecks++;
      if (existenceChecks === 2) release();
      await bothChecked;
    }
    return exists;
  };
  const storage = world.files as typeof world.files & {
    uploadIfAbsent?: (
      path: string,
      bytes: Uint8Array,
      contentType: string,
    ) => Promise<boolean>;
  };
  let firstAttempt: Uint8Array | undefined;
  if (storage.uploadIfAbsent !== undefined) {
    const atomic = storage.uploadIfAbsent.bind(storage);
    storage.uploadIfAbsent = (path, bytes, contentType) => {
      firstAttempt ??= bytes.slice();
      return atomic(path, bytes, contentType);
    };
  }
  let buildNumber = 0;
  world.builder.build = () =>
    Promise.resolve(
      new TextEncoder().encode(`%PDF-racer-${++buildNumber}`),
    );

  const outcomes = await Promise.allSettled([publish(world), publish(world)]);
  assertEquals(
    outcomes.filter((outcome) => outcome.status === "fulfilled").length,
    1,
  );
  const rejected = outcomes.filter(
    (outcome) => outcome.status === "rejected",
  );
  assertEquals(rejected.length, 1);
  if (rejected[0].status === "rejected") {
    assertEquals(rejected[0].reason instanceof DomainError, true);
    assertEquals(rejected[0].reason.code, "TEMPLATE_ALREADY_EXISTS");
  }
  assertEquals(
    text(await world.files.read(TEMPLATE_PATH)),
    text(firstAttempt!),
  );
});

Deno.test("a wrong approval phrase stops publish before any read, build or upload", async () => {
  const world = await templateWorld();
  for (
    const approvalPhrase of [
      "",
      "publicar plantilla " + EVENT_CODE,
      PHRASE + " ",
      "PUBLICAR PLANTILLA otro-evento",
    ]
  ) {
    const error = await assertRejects(
      () => publish(world, { approvalPhrase }),
      DomainError,
    );
    assertEquals(error.code, "APPROVAL_REQUIRED");
  }
  assertEquals(world.sources.lookups, []);
  assertEquals(world.builder.builds.length, 0);
  assertEquals(world.files.files.has(TEMPLATE_PATH), false);
  assertEquals(world.files.files.size, 2);
});

Deno.test("an existing template is kept unless replace is true", async () => {
  const world = await templateWorld({ existingTemplate: true });
  const error = await assertRejects(() => publish(world), DomainError);
  assertEquals(error.code, "TEMPLATE_ALREADY_EXISTS");
  assertEquals(text(world.files.files.get(TEMPLATE_PATH)!.bytes), "%PDF-old");
  assertEquals(world.builder.builds.length, 0);
});

Deno.test("replace overwrites the template and reports it with the issued count", async () => {
  const world = await templateWorld({ existingTemplate: true });
  world.certificates.seed({
    id: "row-1",
    eventCode: EVENT_CODE,
    email: "a@example.invalid",
    name: "Person",
    registrationId: null,
    code: "ECCIA-UT1-AAAAAAAA",
    validationUrl: null,
    storagePath: null,
    status: "emailed",
    renderingStartedAt: null,
    attempts: 1,
    error: null,
  });
  const result = await publish(world, { replace: true });
  assertEquals(result, {
    kind: "published",
    templateExists: true,
    replaced: true,
    issuedCertificates: 1,
  });
  assertEquals(
    text(world.files.files.get(TEMPLATE_PATH)!.bytes),
    `%PDF-built ${EVENT_CODE}`,
  );
});

Deno.test("replace on a missing template is a plain publish", async () => {
  const world = await templateWorld();
  const result = await publish(world, { replace: true });
  assertEquals(
    result.kind === "published" && [result.templateExists, result.replaced],
    [false, false],
  );
});

Deno.test("an unknown event is EVENT_NOT_FOUND in both modes and writes nothing", async () => {
  const world = await templateWorld({ source: null });
  const preview = await assertRejects(
    () =>
      generateCertificateTemplate(
        { eventCode: EVENT_CODE, mode: "preview" },
        world.dependencies,
      ),
    DomainError,
  );
  assertEquals(preview.code, "EVENT_NOT_FOUND");
  const published = await assertRejects(() => publish(world), DomainError);
  assertEquals(published.code, "EVENT_NOT_FOUND");
  assertEquals(world.builder.builds.length, 0);
  assertEquals(world.files.files.has(TEMPLATE_PATH), false);
});

Deno.test("incomplete event content is reported with its fields and builds nothing", async () => {
  const world = await templateWorld({
    source: templateSource({ description: null, signers: [] }),
  });
  const error = await assertRejects(() => publish(world), DomainError);
  assertEquals(error.code, "TEMPLATE_CONTENT_INCOMPLETE");
  assertEquals(error.fields, ["description", "signers"]);
  assertEquals(world.builder.builds.length, 0);
});

Deno.test("a failing builder, signature read or upload is TEMPLATE_GENERATION_FAILED", async () => {
  const builderFails = await templateWorld();
  builderFails.builder.fail = new Error("boom with /secret/path");
  const first = await assertRejects(
    () => publish(builderFails),
    DomainError,
  );
  assertEquals(first.code, "TEMPLATE_GENERATION_FAILED");
  assertEquals(first.message.includes("secret"), false);
  assertEquals(builderFails.files.files.has(TEMPLATE_PATH), false);

  const readFails = await templateWorld();
  readFails.files.failRead = true;
  assertEquals(
    (await assertRejects(() => publish(readFails), DomainError)).code,
    "TEMPLATE_GENERATION_FAILED",
  );

  const missingSignature = await templateWorld();
  missingSignature.files.files.delete("firmas/luis_mora.png");
  assertEquals(
    (await assertRejects(() => publish(missingSignature), DomainError)).code,
    "TEMPLATE_GENERATION_FAILED",
  );

  const uploadFails = await templateWorld();
  uploadFails.files.failUpload = true;
  assertEquals(
    (await assertRejects(() => publish(uploadFails), DomainError)).code,
    "TEMPLATE_GENERATION_FAILED",
  );

  const existsFails = await templateWorld();
  existsFails.files.failExists = true;
  assertEquals(
    (await assertRejects(() => publish(existsFails), DomainError)).code,
    "TEMPLATE_GENERATION_FAILED",
  );

  const storageDown = await templateWorld();
  storageDown.dependencies.files.read = () =>
    Promise.reject(new FileStorageUnavailableError("read", 500));
  assertEquals(
    (await assertRejects(() => publish(storageDown), DomainError)).code,
    "TEMPLATE_GENERATION_FAILED",
  );
});

Deno.test("a failure names only the step that failed, database lookups included", async () => {
  const stageOf = async (
    breakWorld: (world: Awaited<ReturnType<typeof templateWorld>>) => void,
    mode: "preview" | "publish" = "publish",
  ) => {
    const world = await templateWorld();
    breakWorld(world);
    const error = await assertRejects(
      () =>
        mode === "publish" ? publish(world) : generateCertificateTemplate(
          { eventCode: EVENT_CODE, mode: "preview" },
          world.dependencies,
        ),
      DomainError,
    );
    return { code: error.code as string, fields: error.fields };
  };
  const failed = (stage: string) => ({
    code: "TEMPLATE_GENERATION_FAILED" as string,
    fields: [stage] as readonly string[] | undefined,
  });
  const down = () => Promise.reject(new Error("db down at /secret/path"));

  assertEquals(
    await stageOf((world) => world.dependencies.sources.find = down),
    failed("event"),
  );
  assertEquals(
    await stageOf((world) => world.files.failExists = true),
    failed("existing_template"),
  );
  assertEquals(
    await stageOf((world) =>
      world.dependencies.certificates.countIssued = down
    ),
    failed("issued_certificates"),
  );
  assertEquals(
    await stageOf((world) => world.files.failRead = true),
    failed("signatures"),
  );
  assertEquals(
    await stageOf((world) => world.builder.fail = new Error("boom")),
    failed("build"),
  );
  assertEquals(
    await stageOf((world) => world.renderer.fail = true, "preview"),
    failed("preview"),
  );
  assertEquals(
    await stageOf((world) => world.files.failUpload = true),
    failed("upload"),
  );
});

Deno.test("a failing preview renderer is TEMPLATE_GENERATION_FAILED", async () => {
  const world = await templateWorld();
  world.renderer.fail = true;
  const error = await assertRejects(
    () =>
      generateCertificateTemplate(
        { eventCode: EVENT_CODE, mode: "preview" },
        world.dependencies,
      ),
    DomainError,
  );
  assertEquals(error.code, "TEMPLATE_GENERATION_FAILED");
});

Deno.test("a DomainError from the builder reaches the caller unchanged", async () => {
  const world = await templateWorld();
  world.builder.fail = new DomainError("TEMPLATE_TEXT_OVERFLOW", [
    "description",
  ]);
  const error = await assertRejects(() => publish(world), DomainError);
  assertEquals(error.code, "TEMPLATE_TEXT_OVERFLOW");
  assertEquals(error.fields, ["description"]);
  assertEquals(world.files.files.has(TEMPLATE_PATH), false);
});
