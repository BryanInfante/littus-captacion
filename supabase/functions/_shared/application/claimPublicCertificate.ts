import {
  CERTIFICATE_CLAIM_SCOPE,
  EMAIL_CERTIFICATE_CLAIM_LIMIT,
  IP_CERTIFICATE_CLAIM_LIMIT,
} from "../domain/requestLimits.ts";
import { DomainError } from "../domain/errors.ts";
import type { HumanChallenge } from "../ports/humanChallenge.ts";
import type { RequestLimits } from "../ports/requestLimits.ts";
import { consumeRequestLimit } from "./consumeRequestLimit.ts";
import {
  type CertificateOutcome,
  issueCertificate,
  type IssueCertificateDependencies,
  type IssueCertificateInput,
} from "./issueCertificate.ts";

export type ClaimPublicCertificateInput = IssueCertificateInput & {
  readonly challengeToken: string;
  readonly remoteIp: string;
};

export type PublicCertificateClaimPorts = IssueCertificateDependencies & {
  readonly humanChallenge: HumanChallenge;
  readonly requestLimits: RequestLimits;
};

// Abuse protection in front of the issuance use case, like the registration
// one. A failed challenge consumes no limit; attempts that pass it count even
// when the person turns out not to be registered. The counters are scoped to
// claims, so they never share budget with registrations.
export const claimPublicCertificate = async (
  input: ClaimPublicCertificateInput,
  ports: PublicCertificateClaimPorts,
  now: Date,
): Promise<CertificateOutcome> => {
  // The token and the IP stop here: they never reach the issuance flow.
  const { challengeToken, remoteIp, ...claim } = input;
  if (!await ports.humanChallenge.verify(challengeToken, remoteIp)) {
    throw new DomainError("CHALLENGE_FAILED");
  }
  await consumeRequestLimit(
    ports.requestLimits,
    { kind: "ip", value: remoteIp, scope: CERTIFICATE_CLAIM_SCOPE },
    IP_CERTIFICATE_CLAIM_LIMIT,
  );
  await consumeRequestLimit(
    ports.requestLimits,
    { kind: "email", value: claim.email.value, scope: CERTIFICATE_CLAIM_SCOPE },
    EMAIL_CERTIFICATE_CLAIM_LIMIT,
  );
  return await issueCertificate(claim, ports, now);
};
