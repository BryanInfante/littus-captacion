import { loadWebhookConfig } from "../config.ts";
import { withSecretHeader } from "./secretHeader.ts";

export type WebhookHandler = (request: Request) => Response | Promise<Response>;
export type WebhookSecretProvider = () => string;

const HEADER_NAME = "x-eccia-webhook-secret";

export const withWebhookAuth = (
  handler: WebhookHandler,
  resolveSecret: WebhookSecretProvider = () =>
    loadWebhookConfig().webhookSecret,
): WebhookHandler => withSecretHeader(HEADER_NAME, handler, resolveSecret);
