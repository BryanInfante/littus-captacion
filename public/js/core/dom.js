// @ts-check
/// <reference lib="dom" />

// DOM building blocks shared by the funnel views. Pure: they only create and
// look up elements in the document they receive.

/**
 * @template {keyof HTMLElementTagNameMap} K
 * @param {Document} document
 * @param {K} tag
 * @param {{ className?: string, id?: string, text?: string, attributes?: Record<string, string> }} [options]
 * @returns {HTMLElementTagNameMap[K]}
 */
export const create = (document, tag, options = {}) => {
  const element = document.createElement(tag);
  if (options.className !== undefined) element.className = options.className;
  if (options.id !== undefined) element.id = options.id;
  if (options.text !== undefined) element.textContent = options.text;
  for (const [name, value] of Object.entries(options.attributes ?? {})) {
    element.setAttribute(name, value);
  }
  return element;
};

/**
 * @param {Document} document
 * @param {string} id
 * @returns {HTMLElement}
 */
export const required = (document, id) => {
  const element = document.getElementById(id);
  if (element === null) throw new Error(`Missing #${id}`);
  return element;
};

/**
 * A label with the required mark, as on the landing form.
 *
 * @param {Document} document
 * @param {string} forId
 * @param {string} text
 */
export const requiredLabel = (document, forId, text) => {
  const label = create(document, "label", { attributes: { for: forId } });
  label.append(
    `${text} `,
    create(document, "span", {
      className: "required-mark",
      text: "*",
      attributes: { "aria-hidden": "true" },
    }),
  );
  return label;
};

/**
 * @param {Document} document
 * @param {string} id
 */
export const fieldError = (document, id) => {
  const error = create(document, "p", { className: "field-error", id });
  error.hidden = true;
  return error;
};

/**
 * @param {Document} document
 * @param {{ id: string, label: string, help: string, attributes: Record<string, string>, required?: boolean }} field
 */
export const textField = (document, field) => {
  const wrapper = create(document, "div", { className: "field" });
  const input = create(document, "input", {
    className: "input",
    id: field.id,
    attributes: {
      name: field.id,
      ...(field.required === false ? {} : { required: "" }),
      "aria-describedby": `${field.id}-help ${field.id}-error`,
      ...field.attributes,
    },
  });
  wrapper.append(
    field.required === false
      ? create(document, "label", {
        attributes: { for: field.id },
        text: field.label,
      })
      : requiredLabel(document, field.id, field.label),
    input,
    create(document, "p", {
      className: "field-help",
      id: `${field.id}-help`,
      text: field.help,
    }),
    fieldError(document, `${field.id}-error`),
  );
  return { wrapper, input };
};
