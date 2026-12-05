import { DomainError } from "../domain/errors.ts";
import type { RequestLimitPolicy } from "../domain/requestLimits.ts";
import type { RequestLimitKey, RequestLimits } from "../ports/requestLimits.ts";

// One attempt against a key's window; an exhausted window is a domain error
// that carries the delay the client must wait.
export const consumeRequestLimit = async (
  limits: RequestLimits,
  key: RequestLimitKey,
  policy: RequestLimitPolicy,
): Promise<void> => {
  const decision = await limits.consume(key, policy);
  if (!decision.allowed) {
    throw new DomainError("RATE_LIMITED", decision.retryAfterSeconds);
  }
};
