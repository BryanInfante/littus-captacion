import { assertEquals, assertThrows } from "../dev_deps.ts";
import {
  type CertificateTemplateSource,
  parseCertificateTemplateContent,
} from "../../_shared/domain/certificateTemplate.ts";
import { DomainError } from "../../_shared/domain/errors.ts";
import { templateSource } from "../fixtures/certificateTemplate.ts";

const fieldsOf = (source: CertificateTemplateSource): readonly string[] => {
  const error = assertThrows(
    () => parseCertificateTemplateContent(source),
    DomainError,
  );
  assertEquals(error.code, "TEMPLATE_CONTENT_INCOMPLETE");
  return error.fields ?? [];
};

const signer = (overrides: Record<string, string> = {}) => ({
  name: "Ana Perez",
  role: "Directora",
  signaturePath: "firmas/ana.png",
  ...overrides,
});

Deno.test("a complete source parses with every text trimmed", () => {
  const content = parseCertificateTemplateContent(templateSource({
    titleLine1: "  Domina la lectura ",
    titleLine2: " del Scan A  ",
    description: "\tDescripcion\n",
    durationText: " 2 horas ",
    dateText: " 3 de julio de 2026 ",
    signers: [{
      name: " Ana Perez ",
      role: " Directora ",
      signaturePath: " firmas/ana-perez.png ",
    }],
  }));
  assertEquals(content, {
    eventCode: templateSource().eventCode,
    titleLine1: "Domina la lectura",
    titleLine2: "del Scan A",
    description: "Descripcion",
    durationText: "2 horas",
    dateText: "3 de julio de 2026",
    signers: [{
      name: "Ana Perez",
      role: "Directora",
      signaturePath: "firmas/ana-perez.png",
    }],
  });
});

Deno.test("the second title line is optional and two signers keep their order", () => {
  const content = parseCertificateTemplateContent(
    templateSource({ titleLine2: null }),
  );
  assertEquals(content.titleLine2, null);
  assertEquals(content.signers.map((entry) => entry.name), [
    "Ana Perez",
    "Luis Mora",
  ]);
});

Deno.test("the limits are inclusive and counted in characters", () => {
  const content = parseCertificateTemplateContent(templateSource({
    titleLine1: "a".repeat(40),
    titleLine2: "b".repeat(40),
    description: "ñ".repeat(220),
    durationText: "c".repeat(20),
    dateText: "d".repeat(40),
    signers: [signer({ name: "e".repeat(60), role: "f".repeat(60) })],
  }));
  assertEquals(content.description.length, 220);
  // An emoji is one character for the limit, like the database check.
  parseCertificateTemplateContent(templateSource({
    titleLine1: "\u{1F600}".repeat(40),
  }));
});

Deno.test("each text field past its limit or blank is reported by name", () => {
  const cases: [Partial<CertificateTemplateSource>, string][] = [
    [{ titleLine1: "a".repeat(41) }, "title_line_1"],
    [{ titleLine1: "   " }, "title_line_1"],
    [{ titleLine2: "a".repeat(41) }, "title_line_2"],
    [{ titleLine2: "  " }, "title_line_2"],
    [{ description: "a".repeat(221) }, "description"],
    [{ description: null }, "description"],
    [{ durationText: "a".repeat(21) }, "duration"],
    [{ durationText: null }, "duration"],
    [{ dateText: "a".repeat(41) }, "date"],
    [{ dateText: "" }, "date"],
  ];
  for (const [override, field] of cases) {
    assertEquals(fieldsOf(templateSource(override)), [field]);
  }
});

Deno.test("every invalid field is listed in the documented order", () => {
  assertEquals(
    fieldsOf(templateSource({
      dateText: null,
      description: null,
      titleLine2: "x".repeat(41),
      titleLine1: "",
      durationText: null,
      signers: [
        signer({ name: "", role: "r".repeat(61), signaturePath: "x.png" }),
        signer(),
        signer({ role: "" }),
      ],
    })),
    [
      "title_line_1",
      "title_line_2",
      "description",
      "duration",
      "date",
      "signers",
      "signers[1].name",
      "signers[1].role",
      "signers[1].signature_path",
      "signers[3].role",
    ],
  );
});

Deno.test("zero and three signers are reported as signers", () => {
  assertEquals(fieldsOf(templateSource({ signers: [] })), ["signers"]);
  assertEquals(
    fieldsOf(templateSource({ signers: [signer(), signer(), signer()] })),
    ["signers"],
  );
});

Deno.test("a signature path must be firmas/<file>.png with a safe file name", () => {
  for (
    const path of [
      "",
      "ana.png",
      "firmas/ana.jpg",
      "firmas/.png",
      "firmas/a b.png",
      "firmas/../ana.png",
      "firmas/sub/ana.png",
      "/firmas/ana.png",
      "plantillas/ana.png",
      "firmas/ana.png.exe",
    ]
  ) {
    assertEquals(
      fieldsOf(templateSource({ signers: [signer({ signaturePath: path })] })),
      ["signers[1].signature_path"],
    );
  }
});

Deno.test("signer numbering starts at one for the second signer too", () => {
  assertEquals(
    fieldsOf(templateSource({ signers: [signer(), signer({ name: "" })] })),
    ["signers[2].name"],
  );
});

Deno.test("the other domain errors carry no fields", () => {
  assertEquals(new DomainError("EVENT_NOT_FOUND").fields, undefined);
  assertEquals(new DomainError("RATE_LIMITED", 3).fields, undefined);
});

Deno.test("fields are copied so a caller cannot change them afterwards", () => {
  const fields = ["description"];
  const error = new DomainError("TEMPLATE_TEXT_OVERFLOW", fields);
  fields.push("date");
  assertEquals(error.fields, ["description"]);
});
