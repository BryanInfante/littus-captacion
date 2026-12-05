/// <reference lib="dom" />
import { assertEquals } from "../dev_deps.ts";
import type {
  ClaimRequest,
  ClaimResult,
  PublicEvent,
} from "../../../../public/js/core/api.js";
import type { Challenge } from "../../../../public/js/core/turnstile.js";
import { startClaimPage } from "../../../../public/js/reclamar-certificado/container.js";
import { byId, type FakePage, loadClaimPage } from "./fake_dom.ts";

const EVENT: PublicEvent = {
  code: "webinar-scan-a",
  title: "Webinar de ultrasonido",
  type: "webinar",
  summary: null,
  dateText: null,
  date: null,
  duration: null,
  registrationOpensAt: null,
  registrationClosesAt: null,
  requiresInspectorProfile: false,
};

const CODE = "UT1-0123ABCD";
const VALIDATION = `https://site.example/validar-certificado.html?code=${CODE}`;
const DOWNLOAD = `https://api.example/download-certificate?code=${CODE}`;

const issued = (
  status: "issued" | "already_issued" | "pending" | "issued_email_delayed" =
    "issued",
): ClaimResult => ({
  ok: true,
  status,
  code: CODE,
  validationUrl: VALIDATION,
  certificateUrl: DOWNLOAD,
});

const failed = (
  error: Extract<ClaimResult, { ok: false }>["error"],
  retryAfterSeconds: number | null = null,
): ClaimResult => ({ ok: false, error, retryAfterSeconds });

const deferred = <T>() => {
  let resolve: (value: T) => void = () => {};
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
};

// Lets pending promise callbacks (fetch, render, submit) run to completion.
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

type Options = {
  search?: string;
  catalog?: () => Promise<PublicEvent | null>;
  claim?: (request: ClaimRequest) => Promise<ClaimResult>;
  challenge?: () => Promise<Challenge>;
};

const start = async (options: Options = {}) => {
  const page = await loadClaimPage();
  const catalogCalls: string[] = [];
  const claims: ClaimRequest[] = [];
  const challengeSlots: HTMLElement[] = [];
  let token: string | null = "token-1";
  let resets = 0;
  const challenge: Challenge = {
    token: () => token,
    reset: () => {
      resets += 1;
      token = null;
    },
  };
  await startClaimPage({
    document: page.document,
    search: options.search ?? "?evento=webinar-scan-a",
    api: {
      fetchPublicEvent: (code) => {
        catalogCalls.push(code);
        return options.catalog?.() ?? Promise.resolve(EVENT);
      },
      claimCertificate: (request) => {
        claims.push(request);
        return options.claim?.(request) ?? Promise.resolve(issued());
      },
    },
    loadChallenge: (slot) => {
      challengeSlots.push(slot);
      return options.challenge?.() ?? Promise.resolve(challenge);
    },
  });
  await settle();
  return {
    page,
    catalogCalls,
    claims,
    challengeSlots,
    resets: () => resets,
    setToken: (value: string | null) => {
      token = value;
    },
  };
};

const text = (element: Element | null): string =>
  (element?.textContent ?? "").replace(/\s+/g, " ").trim();

const heading = (page: FakePage) => text(byId(page.document, "reclamo-titulo"));

const input = (page: FakePage, id: string) =>
  byId(page.document, id) as HTMLInputElement;

const fillForm = (page: FakePage) => {
  input(page, "nombre-certificado").value = "  Ana   María Pérez ";
  input(page, "correo").value = " Ana@Example.com ";
};

const submitForm = (page: FakePage) => {
  const form = page.document.querySelector("form");
  if (form === null) throw new Error("No form");
  page.submit(form);
};

const fieldError = (page: FakePage, id: string) =>
  text(byId(page.document, `${id}-error`));

Deno.test("a missing or malformed event code never queries the catalog", async (t) => {
  await t.step("missing", async () => {
    const { page, catalogCalls } = await start({ search: "" });
    assertEquals(heading(page), "Falta el evento");
    assertEquals(catalogCalls, []);
  });
  await t.step("malformed", async () => {
    const { page, catalogCalls } = await start({ search: "?evento=ab" });
    assertEquals(heading(page), "No encontramos este evento");
    assertEquals(catalogCalls, []);
  });
});

Deno.test("catalog outcomes select the page state and only a listed event shows the form", async (t) => {
  await t.step("not found or inactive", async () => {
    const { page, catalogCalls, challengeSlots } = await start({
      catalog: () => Promise.resolve(null),
    });
    assertEquals(catalogCalls, ["webinar-scan-a"]);
    assertEquals(heading(page), "No encontramos este evento");
    assertEquals(page.document.querySelector("form"), null);
    assertEquals(challengeSlots, []);
  });
  await t.step("unavailable", async () => {
    const { page } = await start({
      catalog: () => Promise.reject(new Error("down")),
    });
    assertEquals(heading(page), "No pudimos cargar el evento");
    assertEquals(page.document.querySelector("form"), null);
  });
  await t.step("listed", async () => {
    const { page, challengeSlots } = await start();
    assertEquals(heading(page), "Webinar de ultrasonido");
    assertEquals(challengeSlots, [byId(page.document, "verificacion")]);
  });
});

Deno.test("a valid claim is sent once with normalized values and shows the certificate", async () => {
  const { page, claims, resets } = await start();
  fillForm(page);
  submitForm(page);
  await settle();

  assertEquals(claims, [{
    eventCode: "webinar-scan-a",
    name: "Ana María Pérez",
    email: "ana@example.com",
    challengeToken: "token-1",
  }]);
  assertEquals(resets(), 1);
  const success = byId(page.document, "reclamo-exito-titulo");
  assertEquals(text(success), "Tu certificado está listo");
  assertEquals(page.focused(), success);
  assertEquals(
    [...page.document.querySelectorAll("#reclamo-contenido a")].map((link) =>
      link.getAttribute("href")
    ),
    [DOWNLOAD, VALIDATION],
  );
});

Deno.test("each issued status shows its own message", async (t) => {
  const cases: ["already_issued" | "issued_email_delayed", string][] = [
    ["already_issued", "Tu certificado ya estaba emitido"],
    ["issued_email_delayed", "Tu certificado está listo"],
  ];
  for (const [status, expected] of cases) {
    await t.step(status, async () => {
      const { page } = await start({
        claim: () => Promise.resolve(issued(status)),
      });
      fillForm(page);
      submitForm(page);
      await settle();
      assertEquals(
        text(byId(page.document, "reclamo-exito-titulo")),
        expected,
      );
    });
  }
});

Deno.test("a pending certificate keeps the form, shows a notice and asks for a fresh check", async () => {
  const { page, claims, resets } = await start({
    claim: () => Promise.resolve(issued("pending")),
  });
  fillForm(page);
  submitForm(page);
  await settle();

  assertEquals(claims.length, 1);
  assertEquals(resets(), 1);
  assertEquals(page.document.querySelector("form") !== null, true);
  assertEquals(page.document.querySelector("#reclamo-contenido a"), null);
  assertEquals(
    text(byId(page.document, "reclamo-estado")),
    "Tu certificado se está generando Ya recibimos tu solicitud. Vuelve a enviar el formulario en unos minutos para descargarlo.",
  );
  // The person's data stays so asking again is one click.
  assertEquals(input(page, "nombre-certificado").value, "Ana María Pérez");
  assertEquals(input(page, "correo").value, "ana@example.com");
});

Deno.test("invalid fields are announced and nothing is sent", async () => {
  const { page, claims } = await start();
  input(page, "nombre-certificado").value = "Anamaria";
  input(page, "correo").value = "ana";
  submitForm(page);
  await settle();

  assertEquals(claims, []);
  assertEquals(
    fieldError(page, "nombre-certificado"),
    "Escribe tu nombre y tu apellido, tal como debe figurar en el certificado.",
  );
  assertEquals(
    fieldError(page, "correo"),
    "Escribe un correo válido, por ejemplo nombre@empresa.com.",
  );
  assertEquals(
    input(page, "nombre-certificado").getAttribute("aria-invalid"),
    "true",
  );
  assertEquals(page.focused(), input(page, "nombre-certificado"));
});

Deno.test("the email is normalized when the field loses focus", async () => {
  const { page } = await start();
  input(page, "correo").value = " Ana@Example.com ";
  page.blur(input(page, "correo"));
  assertEquals(input(page, "correo").value, "ana@example.com");
});

Deno.test("a challenge that is loading, failed or unsolved blocks the claim", async (t) => {
  await t.step("still loading", async () => {
    const pending = deferred<Challenge>();
    const { page, claims } = await start({ challenge: () => pending.promise });
    fillForm(page);
    submitForm(page);
    await settle();
    assertEquals(claims, []);
    assertEquals(
      fieldError(page, "verificacion"),
      "Completa la verificación de seguridad antes de enviar.",
    );
    assertEquals(page.focused(), byId(page.document, "verificacion"));
  });
  await t.step("failed to load", async () => {
    const { page, claims } = await start({
      challenge: () => Promise.reject(new Error("blocked")),
    });
    fillForm(page);
    submitForm(page);
    await settle();
    assertEquals(claims, []);
    assertEquals(
      fieldError(page, "verificacion"),
      "No pudimos cargar la verificación de seguridad. Recarga la página para intentarlo de nuevo.",
    );
  });
  await t.step("not solved", async () => {
    const { page, claims, setToken } = await start();
    setToken(null);
    fillForm(page);
    submitForm(page);
    await settle();
    assertEquals(claims, []);
    assertEquals(
      fieldError(page, "verificacion"),
      "Completa la verificación de seguridad antes de enviar.",
    );
  });
});

Deno.test("each API error is announced where the person can act on it", async (t) => {
  const cases: [string, ClaimResult, string, string][] = [
    [
      "NOT_REGISTERED",
      failed("NOT_REGISTERED"),
      "correo-error",
      "No encontramos una inscripción con este correo en este evento. Usa el correo con el que te inscribiste.",
    ],
    [
      "CHALLENGE_FAILED",
      failed("CHALLENGE_FAILED"),
      "verificacion-error",
      "No pudimos confirmar la verificación de seguridad. Complétala de nuevo y vuelve a enviar.",
    ],
    [
      "INVALID_INPUT",
      failed("INVALID_INPUT"),
      "nombre-certificado-error",
      "Revisa el nombre y el correo: algún dato no tiene el formato esperado.",
    ],
    [
      "RATE_LIMITED",
      failed("RATE_LIMITED", 120),
      "reclamo-estado",
      "Demasiados intentos Espera 2 minutos antes de volver a intentarlo.",
    ],
    [
      "CERTIFICATE_NOT_OFFERED",
      failed("CERTIFICATE_NOT_OFFERED"),
      "reclamo-estado",
      "Este evento no emite certificado Este evento no tiene certificado disponible para reclamar.",
    ],
    [
      "EVENT_NOT_FOUND",
      failed("EVENT_NOT_FOUND"),
      "reclamo-estado",
      "Evento no disponible Este evento ya no está disponible.",
    ],
    [
      "CERTIFICATE_GENERATION_FAILED",
      failed("CERTIFICATE_GENERATION_FAILED"),
      "reclamo-estado",
      "No pudimos generar tu certificado Fue un problema temporal. Inténtalo de nuevo en unos minutos.",
    ],
    [
      "NETWORK_ERROR",
      failed("NETWORK_ERROR"),
      "reclamo-estado",
      "No pudimos conectar Revisa tu conexión a internet e inténtalo de nuevo.",
    ],
    [
      "UNEXPECTED_RESPONSE",
      failed("UNEXPECTED_RESPONSE"),
      "reclamo-estado",
      "No pudimos procesar tu solicitud Inténtalo de nuevo en unos minutos.",
    ],
  ];
  for (const [name, result, id, expected] of cases) {
    await t.step(name, async () => {
      const { page, resets } = await start({
        claim: () => Promise.resolve(result),
      });
      fillForm(page);
      submitForm(page);
      await settle();
      assertEquals(text(byId(page.document, id)), expected);
      // The form stays for another try, with a spent token discarded.
      assertEquals(page.document.querySelector("form") !== null, true);
      assertEquals(resets(), 1);
    });
  }
});

Deno.test("a client that throws is reported as a generic retry message", async () => {
  const { page, resets } = await start({
    claim: () => Promise.reject(new Error("boom")),
  });
  fillForm(page);
  submitForm(page);
  await settle();
  assertEquals(
    text(byId(page.document, "reclamo-estado")),
    "No pudimos procesar tu solicitud Inténtalo de nuevo en unos minutos.",
  );
  assertEquals(resets(), 1);
});

Deno.test("a second submit while a claim is in flight is ignored", async () => {
  const pending = deferred<ClaimResult>();
  const { page, claims } = await start({ claim: () => pending.promise });
  fillForm(page);
  submitForm(page);
  await settle();
  assertEquals(
    page.document.querySelector("form")?.getAttribute("aria-busy"),
    "true",
  );
  submitForm(page);
  await settle();
  assertEquals(claims.length, 1);
  pending.resolve(issued());
  await settle();
  assertEquals(claims.length, 1);
  assertEquals(
    text(byId(page.document, "reclamo-exito-titulo")),
    "Tu certificado está listo",
  );
});

Deno.test("feedback from a previous attempt is cleared and the retry uses the new token", async () => {
  const results = [failed("NOT_REGISTERED"), issued()];
  const { page, claims, setToken } = await start({
    claim: () => Promise.resolve(results.shift() ?? issued()),
  });
  fillForm(page);
  submitForm(page);
  await settle();
  assertEquals(fieldError(page, "correo").length > 0, true);

  setToken("token-2");
  submitForm(page);
  await settle();
  assertEquals(claims.map((claim) => claim.challengeToken), [
    "token-1",
    "token-2",
  ]);
  assertEquals(
    text(byId(page.document, "reclamo-exito-titulo")),
    "Tu certificado está listo",
  );
});
