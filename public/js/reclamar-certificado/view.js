// @ts-check
/// <reference lib="dom" />

// Presentational half of the certificate claim page: functions that receive
// data and the document and render it. No state, no network. Event content is
// always inserted with textContent, never parsed as markup. The layout and
// form classes are the registration page's (styles.css), so both pages of the
// funnel look alike without new colors or typography.

import { create, fieldError, required, textField } from "../core/dom.js";

/** @typedef {import("../core/api.js").PublicEvent} PublicEvent */
/** @typedef {import("./model.js").FieldErrors} FieldErrors */
/** @typedef {import("./model.js").ClaimOutcome} ClaimOutcome */

/**
 * The form controls the container wires and reads.
 *
 * @typedef {object} FormRefs
 * @property {HTMLFormElement} form
 * @property {HTMLInputElement} name
 * @property {HTMLInputElement} email
 * @property {HTMLElement} challengeSlot
 * @property {HTMLButtonElement} submit
 * @property {HTMLElement} status
 */

const EYEBROW = "Certificado";
const SUBMIT_LABEL = "Reclamar certificado";
const SUBMITTING_LABEL = "Enviando…";

/**
 * @param {Document} document
 * @param {string} title
 */
const renderHeader = (document, title) => {
  required(document, "reclamo-evento").replaceChildren(
    create(document, "p", { className: "section-eyebrow", text: EYEBROW }),
    create(document, "h1", { id: "reclamo-titulo", text: title }),
  );
};

/**
 * @param {Document} document
 * @param {Node[]} children
 */
const renderContent = (document, children) => {
  required(document, "reclamo-contenido").replaceChildren(...children);
};

/**
 * @param {Document} document
 * @param {string} title
 * @param {string} message
 */
const renderNotice = (document, title, message) => {
  renderHeader(document, title);
  renderContent(document, [
    create(document, "p", { className: "inscripcion-aviso", text: message }),
  ]);
};

/** @param {Document} document */
export const renderMissingEvent = (document) =>
  renderNotice(
    document,
    "Falta el evento",
    "El enlace no indica de qué evento quieres reclamar el certificado. Revisa que el enlace esté completo.",
  );

/** @param {Document} document */
export const renderEventNotFound = (document) =>
  renderNotice(
    document,
    "No encontramos este evento",
    "El enlace no corresponde a un evento disponible. Revisa que el enlace esté completo.",
  );

/** @param {Document} document */
export const renderCatalogUnavailable = (document) =>
  renderNotice(
    document,
    "No pudimos cargar el evento",
    "Ocurrió un problema al consultar la información. Recarga la página en unos minutos.",
  );

/**
 * Renders the event title and the claim form.
 *
 * @param {Document} document
 * @param {PublicEvent} event
 * @returns {FormRefs}
 */
export const renderClaimForm = (document, event) => {
  renderHeader(document, event.title);
  document.title = `${event.title} | Certificado ECCIA`;

  const form = create(document, "form", {
    id: "reclamo-formulario",
    attributes: { novalidate: "", "aria-busy": "false" },
  });
  const note = create(document, "p", { className: "inscripcion-nota" });
  note.append(
    "Los campos marcados con ",
    create(document, "span", {
      className: "required-mark",
      text: "*",
      attributes: { "aria-hidden": "true" },
    }),
    create(document, "span", {
      className: "visually-hidden",
      text: "un asterisco",
    }),
    " son obligatorios.",
  );

  const name = textField(document, {
    id: "nombre-certificado",
    label: "Nombre completo",
    help:
      "Escríbelo exactamente como debe figurar en el certificado, de 5 a 160 caracteres.",
    attributes: { type: "text", autocomplete: "name" },
  });
  const email = textField(document, {
    id: "correo",
    label: "Correo electrónico",
    help: "Campo obligatorio. Debe ser el correo con el que te inscribiste.",
    attributes: {
      type: "email",
      autocomplete: "email",
      inputmode: "email",
      autocapitalize: "none",
      spellcheck: "false",
    },
  });

  const challenge = create(document, "div", { className: "field" });
  const challengeSlot = create(document, "div", {
    className: "challenge-slot",
    id: "verificacion",
    attributes: {
      role: "group",
      "aria-labelledby": "verificacion-label",
      "aria-describedby": "verificacion-error",
    },
  });
  challenge.append(
    create(document, "p", {
      className: "field-label",
      id: "verificacion-label",
      text: "Verificación de seguridad",
    }),
    challengeSlot,
    fieldError(document, "verificacion-error"),
  );

  const submit = create(document, "button", {
    className: "btn-primary submit-button",
    id: "reclamo-enviar",
    text: SUBMIT_LABEL,
    attributes: { type: "submit" },
  });
  // The live region stays in the document; only its content changes, so
  // screen readers announce each new message.
  const status = create(document, "div", {
    id: "reclamo-estado",
    attributes: { role: "status" },
  });

  form.append(
    note,
    name.wrapper,
    email.wrapper,
    challenge,
    submit,
    status,
  );
  renderContent(document, [form]);

  return {
    form,
    name: name.input,
    email: email.input,
    challengeSlot,
    submit,
    status,
  };
};

/**
 * @param {FormRefs} refs
 * @returns {{ name: string, email: string }}
 */
export const readClaimForm = (refs) => ({
  name: refs.name.value,
  email: refs.email.value,
});

/**
 * Shows the values the claim will be sent with, so the person sees what
 * normalization did to them.
 *
 * @param {FormRefs} refs
 * @param {{ name: string, email: string }} values
 */
export const showFieldValues = (refs, values) => {
  refs.name.value = values.name;
  refs.email.value = values.email;
};

/**
 * @param {FormRefs} refs
 * @returns {[keyof FieldErrors, HTMLElement, HTMLElement][]}
 */
const fieldsOf = (refs) => {
  const document = refs.form.ownerDocument;
  return [
    ["name", refs.name, required(document, "nombre-certificado-error")],
    ["email", refs.email, required(document, "correo-error")],
    ["challenge", refs.challengeSlot, required(document, "verificacion-error")],
  ];
};

/** @param {FormRefs} refs */
export const clearFeedback = (refs) => {
  for (const [, control, error] of fieldsOf(refs)) {
    control.removeAttribute("aria-invalid");
    error.textContent = "";
    error.hidden = true;
  }
  refs.status.replaceChildren();
};

/**
 * Shows each message next to its field and focuses the first invalid one.
 *
 * @param {FormRefs} refs
 * @param {FieldErrors} errors
 */
export const showFieldErrors = (refs, errors) => {
  /** @type {HTMLElement | null} */
  let first = null;
  for (const [field, control, error] of fieldsOf(refs)) {
    const message = errors[field];
    if (message === undefined) continue;
    error.textContent = message;
    error.hidden = false;
    if (field === "challenge") {
      // The widget lives in an iframe; the group itself takes the focus.
      control.tabIndex = -1;
    } else {
      control.setAttribute("aria-invalid", "true");
    }
    first ??= control;
  }
  first?.focus();
};

/**
 * @param {FormRefs} refs
 * @param {{ title: string, message: string }} message
 * @param {string} [className]
 * @param {string} [state] `data-state` of the box, if any.
 */
const writeStatus = (refs, message, className, state) => {
  const document = refs.form.ownerDocument;
  const box = create(document, "div", {
    ...(className === undefined ? {} : { className }),
    ...(state === undefined ? {} : { attributes: { "data-state": state } }),
  });
  box.append(
    create(document, "strong", { text: message.title }),
    // Keeps title and message as two phrases for assistive technology.
    " ",
    create(document, "span", { text: message.message }),
  );
  refs.status.replaceChildren(box);
};

/**
 * An error that belongs to no field.
 *
 * @param {FormRefs} refs
 * @param {{ title: string, message: string }} message
 */
export const showStatus = (refs, message) =>
  writeStatus(refs, message, "form-status", "error");

/**
 * Neutral information that is not an error nor a success, such as a
 * certificate that is still being generated.
 *
 * @param {FormRefs} refs
 * @param {{ title: string, message: string }} message
 */
export const showNotice = (refs, message) =>
  writeStatus(refs, message, "inscripcion-aviso");

/**
 * @param {FormRefs} refs
 * @param {boolean} submitting
 */
export const setSubmitting = (refs, submitting) => {
  refs.submit.toggleAttribute("disabled", submitting);
  refs.submit.textContent = submitting ? SUBMITTING_LABEL : SUBMIT_LABEL;
  refs.form.setAttribute("aria-busy", submitting ? "true" : "false");
};

/**
 * Replaces the form with the certificate: its code and the links to download
 * and validate it. Focus moves to the heading so the result is announced.
 *
 * @param {Document} document
 * @param {Extract<ClaimOutcome, { kind: "ready" }>} outcome
 */
export const renderResult = (document, outcome) => {
  const box = create(document, "div", {
    className: "form-status inscripcion-exito",
  });
  const heading = create(document, "h2", {
    id: "reclamo-exito-titulo",
    text: outcome.title,
  });
  heading.tabIndex = -1;
  const code = create(document, "p");
  code.append(
    "Código del certificado: ",
    create(document, "strong", { text: outcome.code }),
  );
  const actions = create(document, "div", { className: "replay-actions" });
  if (outcome.certificateUrl !== null) {
    actions.append(
      create(document, "a", {
        className: "btn-primary",
        text: "Descargar certificado",
        attributes: { href: outcome.certificateUrl },
      }),
    );
  }
  actions.append(
    create(document, "a", {
      className: "btn-secondary",
      text: "Validar certificado",
      attributes: { href: outcome.validationUrl },
    }),
  );
  box.append(
    heading,
    create(document, "p", { text: outcome.message }),
    code,
    actions,
  );
  renderContent(document, [box]);
  heading.focus();
};
