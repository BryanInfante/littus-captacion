import type {
  ConfirmationReadiness,
  ConfirmationState,
} from "../domain/confirmation.ts";
import type { Email } from "../domain/email.ts";
import type {
  Registration,
  RegistrationDetails,
} from "../domain/registration.ts";

export type RegistrationConfirmation = {
  readonly registration: Registration;
  readonly confirmation: ConfirmationState;
  readonly readiness: ConfirmationReadiness;
};

export interface Registrations {
  create(input: RegistrationDetails): Promise<Registration>;
  // A registration belongs to one event: never looked up by email alone.
  findByEmailAndEvent(
    email: Email,
    eventCode: string,
  ): Promise<Registration | null>;
  findForConfirmation(id: string): Promise<RegistrationConfirmation | null>;
  // Never overwrites a confirmation that was already sent.
  saveConfirmation(id: string, state: ConfirmationState): Promise<void>;
  // Ids of up to `limit` registrations whose confirmation is due for a retry
  // at `now` (see isConfirmationRetryDue), oldest first.
  findPendingConfirmations(
    query: { readonly now: Date; readonly limit: number },
  ): Promise<readonly string[]>;
}
