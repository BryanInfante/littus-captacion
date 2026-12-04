/// <reference lib="dom" />
import { assertEquals } from "../dev_deps.ts";
import type { PublicEvent } from "../../../../public/js/core/api.js";
import {
  clearFeedback,
  readClaimForm,
  renderCatalogUnavailable,
  renderClaimForm,
  renderEventNotFound,
  renderMissingEvent,
  renderResult,
  setSubmitting,
  showFieldErrors,
  showFieldValues,
  showNotice,
  showStatus,
} from "../../../../public/js/reclamar-certificado/view.js";
import { byId, loadClaimPage } from "./fake_dom.ts";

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

const text = (element: Element | null): string =>
  (element?.textContent ?? "").replace(/\s+/g, " ").trim();

const content = (document: Document) => byId(document, "reclamo-contenido");
const title = (document: Document) => byId(document, "reclamo-titulo");

Deno.test("the page markup loads brand tokens first and its own module", async () => {
  const { document } = await loadClaimPage();
  const stylesheets = [...document.querySelectorAll('link[rel="stylesheet"]')]
    .map((link) => link.getAttribute("href"))
    .filter((href) => href !== null && !href.startsWith("https://"));
  assertEquals(stylesheets, [
    "brand/tokens.css",
    "brand/components.css",
    "styles.css",
  ]);
  const scripts = [...document.querySelectorAll("script")].map((script) => ({
    type: script.getAttribute("type"),
    src: script.getAttribute("src"),
    inline: text(script),
  }));
  assertEquals(scripts, [{
    type: "module",
    src: "js/reclamar-certificado/main.js",
    inline: "",
  }]);
  assertEquals(document.documentElement.getAttribute("lang"), "es");
  assertEquals(
    text(document.querySelector("#reclamo-contenido [role=status]")),
    "Cargando la información del evento.",
  );
  assertEquals(
    text(document.querySelector(".skip-link")),
    "Saltar al contenido",
  );
});

Deno.test("missing, unknown and unavailable events show a message and no form", async (t) => {
  const cases: [string, (document: Document) => void, string, string][] = [
    [
      "missing",
      renderMissingEvent,
      "Falta el evento",
      "El enlace no indica de qué evento quieres reclamar el certificado. Revisa que el enlace esté completo.",
    ],
    [
      "unknown",
      renderEventNotFound,
      "No encontramos este evento",
      "El enlace no corresponde a un evento disponible. Revisa que el enlace esté completo.",
    ],
    [
      "unavailable",
      renderCatalogUnavailable,
      "No pudimos cargar el evento",
      "Ocurrió un problema al consultar la información. Recarga la página en unos minutos.",
    ],
  ];
  for (const [name, render, heading, message] of cases) {
    await t.step(name, async () => {
      const { document } = await loadClaimPage();
      render(document);
      assertEquals(text(title(document)), heading);
      assertEquals(text(content(document)), message);
      assertEquals(document.querySelector("form"), null);
    });
  }
});

Deno.test("the claim form is labeled, described and wired to the event title", async () => {
  const { document } = await loadClaimPage();
  const refs = renderClaimForm(document, EVENT);

  assertEquals(text(title(document)), "Webinar de ultrasonido");
  assertEquals(text(document.querySelector(".section-eyebrow")), "Certificado");
  assertEquals(document.title, "Webinar de ultrasonido | Certificado ECCIA");
  assertEquals(refs.form.getAttribute("novalidate"), "");
  assertEquals(refs.form.getAttribute("aria-busy"), "false");

  const labels = [...refs.form.querySelectorAll("label")].map((label) => [
    label.getAttribute("for"),
    text(label),
  ]);
  assertEquals(labels, [
    ["nombre-certificado", "Nombre completo *"],
    ["correo", "Correo electrónico *"],
  ]);
  assertEquals(refs.name.id, "nombre-certificado");
  assertEquals(refs.name.getAttribute("autocomplete"), "name");
  assertEquals(refs.name.hasAttribute("required"), true);
  assertEquals(
    text(byId(document, "nombre-certificado-help")),
    "Escríbelo exactamente como debe figurar en el certificado, de 5 a 160 caracteres.",
  );
  assertEquals(refs.email.id, "correo");
  assertEquals(refs.email.getAttribute("type"), "email");
  assertEquals(refs.email.getAttribute("autocomplete"), "email");
  assertEquals(
    text(byId(document, "correo-help")),
    "Campo obligatorio. Debe ser el correo con el que te inscribiste.",
  );
  for (const input of [refs.name, refs.email]) {
    const described = (input.getAttribute("aria-describedby") ?? "").split(" ");
    assertEquals(described, [`${input.id}-help`, `${input.id}-error`]);
    for (const id of described) assertEquals(byId(document, id) !== null, true);
  }
  assertEquals(refs.challengeSlot, byId(document, "verificacion"));
  assertEquals(refs.challengeSlot.getAttribute("role"), "group");
  assertEquals(
    text(byId(document, "verificacion-label")),
    "Verificación de seguridad",
  );
  assertEquals(refs.submit.getAttribute("type"), "submit");
  assertEquals(text(refs.submit), "Reclamar certificado");
  assertEquals(refs.status.getAttribute("role"), "status");
});

Deno.test("event text is inserted as text, never as markup", async () => {
  const { document } = await loadClaimPage();
  renderClaimForm(document, { ...EVENT, title: "<img src=x onerror=boom>" });
  assertEquals(title(document).textContent, "<img src=x onerror=boom>");
  assertEquals(title(document).querySelector("img"), null);
});

Deno.test("readClaimForm returns the values as typed", async () => {
  const { document } = await loadClaimPage();
  const refs = renderClaimForm(document, EVENT);
  refs.name.value = "  Ana  Pérez ";
  refs.email.value = " Ana@Example.com ";
  assertEquals(readClaimForm(refs), {
    name: "  Ana  Pérez ",
    email: " Ana@Example.com ",
  });
});

Deno.test("showFieldValues writes the normalized values back", async () => {
  const { document } = await loadClaimPage();
  const refs = renderClaimForm(document, EVENT);
  showFieldValues(refs, { name: "Ana Pérez", email: "ana@example.com" });
  assertEquals(refs.name.value, "Ana Pérez");
  assertEquals(refs.email.value, "ana@example.com");
});

Deno.test("field errors are announced next to their field and focus the first invalid one", async () => {
  const { document, focused } = await loadClaimPage();
  const refs = renderClaimForm(document, EVENT);

  showFieldErrors(refs, { name: "Nombre mal", email: "Correo mal" });
  assertEquals(refs.name.getAttribute("aria-invalid"), "true");
  assertEquals(refs.email.getAttribute("aria-invalid"), "true");
  assertEquals(text(byId(document, "nombre-certificado-error")), "Nombre mal");
  assertEquals(byId(document, "nombre-certificado-error").hidden, false);
  assertEquals(text(byId(document, "correo-error")), "Correo mal");
  assertEquals(focused(), refs.name);

  clearFeedback(refs);
  assertEquals(refs.name.hasAttribute("aria-invalid"), false);
  assertEquals(refs.email.hasAttribute("aria-invalid"), false);
  assertEquals(byId(document, "nombre-certificado-error").hidden, true);
  assertEquals(text(byId(document, "correo-error")), "");

  showFieldErrors(refs, { email: "Solo correo" });
  assertEquals(refs.name.hasAttribute("aria-invalid"), false);
  assertEquals(focused(), refs.email);
});

Deno.test("a challenge error focuses the widget group without marking an input", async () => {
  const { document, focused } = await loadClaimPage();
  const refs = renderClaimForm(document, EVENT);
  showFieldErrors(refs, { challenge: "Completa la verificación." });
  assertEquals(
    text(byId(document, "verificacion-error")),
    "Completa la verificación.",
  );
  assertEquals(refs.challengeSlot.tabIndex, -1);
  assertEquals(focused(), refs.challengeSlot);
});

Deno.test("status messages and notices go to the live region and clear with feedback", async () => {
  const { document } = await loadClaimPage();
  const refs = renderClaimForm(document, EVENT);

  showStatus(refs, { title: "Demasiados intentos", message: "Espera." });
  const box = refs.status.firstElementChild;
  assertEquals(box?.getAttribute("data-state"), "error");
  assertEquals(text(refs.status), "Demasiados intentos Espera.");

  showNotice(refs, { title: "En proceso", message: "Vuelve pronto." });
  assertEquals(refs.status.childElementCount, 1);
  assertEquals(
    refs.status.firstElementChild?.getAttribute("data-state"),
    null,
  );
  assertEquals(text(refs.status), "En proceso Vuelve pronto.");

  clearFeedback(refs);
  assertEquals(refs.status.childElementCount, 0);
});

Deno.test("setSubmitting disables the button and flags the form busy", async () => {
  const { document } = await loadClaimPage();
  const refs = renderClaimForm(document, EVENT);
  setSubmitting(refs, true);
  assertEquals(refs.submit.hasAttribute("disabled"), true);
  assertEquals(text(refs.submit), "Enviando…");
  assertEquals(refs.form.getAttribute("aria-busy"), "true");
  setSubmitting(refs, false);
  assertEquals(refs.submit.hasAttribute("disabled"), false);
  assertEquals(text(refs.submit), "Reclamar certificado");
  assertEquals(refs.form.getAttribute("aria-busy"), "false");
});

const READY = {
  kind: "ready",
  title: "Tu certificado está listo",
  message: "Descárgalo ahora.",
  code: "UT1-0123ABCD",
  validationUrl:
    "https://site.example/validar-certificado.html?code=UT1-0123ABCD",
  certificateUrl: "https://api.example/download-certificate?code=UT1-0123ABCD",
} as const;

Deno.test("an issued certificate replaces the form with code and both links", async () => {
  const { document, focused } = await loadClaimPage();
  renderClaimForm(document, EVENT);
  renderResult(document, READY);

  assertEquals(document.querySelector("form"), null);
  const heading = byId(document, "reclamo-exito-titulo");
  assertEquals(heading.tagName, "H2");
  assertEquals(text(heading), "Tu certificado está listo");
  assertEquals(heading.tabIndex, -1);
  assertEquals(focused(), heading);
  const box = content(document).firstElementChild;
  assertEquals([...(box?.children ?? [])].map((child) => text(child)), [
    "Tu certificado está listo",
    "Descárgalo ahora.",
    "Código del certificado: UT1-0123ABCD",
    "Descargar certificadoValidar certificado",
  ]);
  const links = [...content(document).querySelectorAll("a")].map((link) => [
    text(link),
    link.getAttribute("href"),
  ]);
  assertEquals(links, [
    ["Descargar certificado", READY.certificateUrl],
    ["Validar certificado", READY.validationUrl],
  ]);
});

Deno.test("a certificate without a stored file omits the download link", async () => {
  const { document } = await loadClaimPage();
  renderResult(document, { ...READY, certificateUrl: null });
  const links = [...content(document).querySelectorAll("a")].map((link) =>
    text(link)
  );
  assertEquals(links, ["Validar certificado"]);
});
