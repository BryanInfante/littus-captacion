import { DomainError } from "../domain/errors.ts";

const MAX_CHALLENGE_TOKEN_LENGTH = 2048;

export const isRecord = (input: unknown): input is Record<string, unknown> =>
  typeof input === "object" && input !== null && !Array.isArray(input);

export const parseChallengeToken = (input: unknown): string => {
  if (typeof input !== "string") throw new DomainError("INVALID_INPUT");
  const token = input.trim();
  if (token.length === 0 || token.length > MAX_CHALLENGE_TOKEN_LENGTH) {
    throw new DomainError("INVALID_INPUT");
  }
  return token;
};

export const readBoundedBody = async (
  request: Request,
  maxBytes: number,
): Promise<Uint8Array> => {
  const header = request.headers.get("content-length");
  if (header !== null) {
    if (!/^\d+$/.test(header)) throw new DomainError("INVALID_INPUT");
    if (Number(header) > maxBytes) {
      throw new DomainError("PAYLOAD_TOO_LARGE");
    }
  }
  if (request.body === null) return new Uint8Array();
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new DomainError("PAYLOAD_TOO_LARGE");
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
};
