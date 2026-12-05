// @ts-check
/// <reference lib="dom" />

// Container of the certificate claim page: owns the page state and the I/O
// (the api client and the human challenge), decides with the pure model and
// renders through the view. Its dependencies are injected, so tests drive the
// whole flow against a fake DOM without a network.

import {
  CHALLENGE_REQUIRED,
  CHALLENGE_UNAVAILABLE,
  describeClaimError,
  describeClaimSuccess,
  normalizeEmail,
  parseEventSlug,
  validateClaim,
} from "./model.js";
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
} from "./view.js";

/** @typedef {import("../core/api.js").PublicEvent} PublicEvent */
/** @typedef {import("../core/api.js").ClaimRequest} ClaimRequest */
/** @typedef {import("../core/api.js").ClaimResult} ClaimResult */
/** @typedef {import("../core/turnstile.js").Challenge} Challenge */

/**
 * @typedef {object} ClaimPageDependencies
 * @property {Document} document
 * @property {string} search The page's `location.search`.
 * @property {{
 *   fetchPublicEvent: (code: string) => Promise<PublicEvent | null>,
 *   claimCertificate: (request: ClaimRequest) => Promise<ClaimResult>,
 * }} api
 * @property {(slot: HTMLElement) => Promise<Challenge>} loadChallenge
 */

/** @type {ClaimResult} */
const UNEXPECTED_FAILURE = {
  ok: false,
  error: "UNEXPECTED_RESPONSE",
  retryAfterSeconds: null,
};

/**
 * @param {ClaimPageDependencies} dependencies
 * @param {PublicEvent} event
 */
const startForm = (dependencies, event) => {
  const { document, api } = dependencies;
  const refs = renderClaimForm(document, event);

  /** @type {{ kind: "loading" } | { kind: "ready", challenge: Challenge } | { kind: "failed" }} */
  let challengeState = { kind: "loading" };
  dependencies.loadChallenge(refs.challengeSlot).then(
    (challenge) => {
      challengeState = { kind: "ready", challenge };
    },
    () => {
      challengeState = { kind: "failed" };
    },
  );

  let submitting = false;

  refs.email.addEventListener("blur", () => {
    refs.email.value = normalizeEmail(refs.email.value);
  });

  refs.form.addEventListener("submit", async (submitEvent) => {
    submitEvent.preventDefault();
    if (submitting) return;
    clearFeedback(refs);

    const validation = validateClaim(readClaimForm(refs));
    if (!validation.ok) {
      showFieldErrors(refs, validation.errors);
      return;
    }
    showFieldValues(refs, validation.values);

    if (challengeState.kind !== "ready") {
      showFieldErrors(refs, {
        challenge: challengeState.kind === "failed"
          ? CHALLENGE_UNAVAILABLE
          : CHALLENGE_REQUIRED,
      });
      return;
    }
    const { challenge } = challengeState;
    const challengeToken = challenge.token();
    if (challengeToken === null) {
      showFieldErrors(refs, { challenge: CHALLENGE_REQUIRED });
      return;
    }

    submitting = true;
    setSubmitting(refs, true);
    /** @type {ClaimResult} */
    let result;
    try {
      result = await api.claimCertificate({
        eventCode: event.code,
        ...validation.values,
        challengeToken,
      });
    } catch {
      result = UNEXPECTED_FAILURE;
    } finally {
      // The token was spent on this request, whatever its outcome.
      challenge.reset();
      submitting = false;
      setSubmitting(refs, false);
    }

    if (result.ok) {
      const outcome = describeClaimSuccess(result);
      if (outcome.kind === "pending") showNotice(refs, outcome);
      else renderResult(document, outcome);
      return;
    }
    const feedback = describeClaimError(result);
    if (feedback.target === "status") {
      showStatus(refs, feedback);
    } else {
      showFieldErrors(refs, { [feedback.target]: feedback.message });
    }
  });
};

/**
 * Renders the page for the event in `?evento=` and, when the public catalog
 * lists it, wires the claim form.
 *
 * @param {ClaimPageDependencies} dependencies
 * @returns {Promise<void>}
 */
export const startClaimPage = async (dependencies) => {
  const { document } = dependencies;
  const slug = parseEventSlug(dependencies.search);
  if (slug.kind === "missing") {
    renderMissingEvent(document);
    return;
  }
  if (slug.kind === "invalid") {
    renderEventNotFound(document);
    return;
  }

  /** @type {PublicEvent | null} */
  let event;
  try {
    event = await dependencies.api.fetchPublicEvent(slug.code);
  } catch {
    renderCatalogUnavailable(document);
    return;
  }

  if (event === null) renderEventNotFound(document);
  else startForm(dependencies, event);
};
