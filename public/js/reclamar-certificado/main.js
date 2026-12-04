// @ts-check
/// <reference lib="dom" />

// Entry point of public/reclamar-certificado.html: wires the real browser
// dependencies into the container. Everything with logic lives in the
// imported modules.

import { createApiClient } from "../core/api.js";
import { TURNSTILE_SITE_KEY } from "../core/config.js";
import { loadTurnstile, renderChallenge } from "../core/turnstile.js";
import { startClaimPage } from "./container.js";

startClaimPage({
  document,
  search: globalThis.location.search,
  api: createApiClient((input, init) => fetch(input, init)),
  loadChallenge: async (slot) =>
    renderChallenge(await loadTurnstile(document), slot, TURNSTILE_SITE_KEY),
});
