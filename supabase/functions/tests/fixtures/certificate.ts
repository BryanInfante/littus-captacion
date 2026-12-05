import { Email } from "../../_shared/domain/email.ts";
import type { Event } from "../../_shared/domain/event.ts";
import { MemoryCertificateRenderer } from "../../_shared/adapters/memory/certificateRenderer.ts";
import { MemoryCertificates } from "../../_shared/adapters/memory/certificates.ts";
import { MemoryEvents } from "../../_shared/adapters/memory/events.ts";
import { MemoryFileStorage } from "../../_shared/adapters/memory/fileStorage.ts";
import { MemoryMailer } from "../../_shared/adapters/memory/mailer.ts";
import { MemoryRegistrations } from "../../_shared/adapters/memory/registrations.ts";
import type { Certificates } from "../../_shared/ports/certificates.ts";
import type { IssueCertificateDependencies } from "../../_shared/application/issueCertificate.ts";
import { scanAContent } from "./eventContent.ts";

export const CERTIFICATE_NOW = new Date("2026-12-04T15:00:00.000Z");
export const SITE = "https://site.example.invalid";
export const API = "https://project.example.invalid";
export const STORAGE_ROOT = "Fixture/Root";
export const PREFIX = "ECCIA-UT1-";
export const EVENT_CODE = scanAContent.code;
export const PERSON_EMAIL = "ana.perez@example.invalid";
export const PERSON_NAME = "Ana María Pérez";
export const TEMPLATE_BYTES = new TextEncoder().encode("%PDF-template");

export const certificateEvent = (overrides: Partial<Event> = {}): Event => ({
  code: EVENT_CODE,
  active: true,
  registrationOpensAt: null,
  registrationClosesAt: null,
  certificatePrefix: PREFIX,
  ...overrides,
});

// Bytes 0A 1B 2C 3D give the code ECCIA-UT1-0A1B2C3D on the first draw; later
// draws walk forward so a second code never repeats the first.
export const sequentialRandom = (): (length: number) => Uint8Array => {
  let draws = 0;
  return (length) => {
    draws += 1;
    return Uint8Array.from(
      { length },
      (_, index) => [0x0a, 0x1b, 0x2c, 0x3d][index % 4] + draws - 1,
    );
  };
};

export const certificateWorld = async (options: {
  event?: Event | null;
  registered?: boolean;
  // The name the person registered with: it is the one printed.
  registeredName?: string;
  template?: boolean;
} = {}) => {
  const event = options.event === undefined
    ? certificateEvent()
    : options.event;
  const events = new MemoryEvents(
    event === null ? [] : [event],
    [scanAContent],
  );
  const registrations = new MemoryRegistrations(
    new MemoryEvents([event ?? certificateEvent()]),
  );
  const registration = options.registered === false ? null : await registrations
    .create({
      eventCode: EVENT_CODE,
      name: options.registeredName ?? PERSON_NAME,
      email: Email.parse(PERSON_EMAIL),
      marketingConsent: false,
    });
  const certificates = new MemoryCertificates();
  const files = new MemoryFileStorage();
  if (options.template !== false) {
    await files.upload(
      `plantillas/${EVENT_CODE}.pdf`,
      TEMPLATE_BYTES,
      "application/pdf",
    );
  }
  const renderer = new MemoryCertificateRenderer();
  const mailer = new MemoryMailer();
  const dependencies: IssueCertificateDependencies = {
    events,
    registrations,
    certificates,
    files,
    renderer,
    mailer,
    randomBytes: sequentialRandom(),
    siteUrl: SITE,
    supabaseUrl: API,
    storageRoot: STORAGE_ROOT,
  };
  return { dependencies, registration, certificates, files, renderer, mailer };
};

// A repository that behaves like `base` except where a test breaks a method.
export const withOverrides = (
  base: Certificates,
  overrides: Partial<Certificates>,
): Certificates => ({
  find: (email, eventCode) => base.find(email, eventCode),
  create: (input) => base.create(input),
  restart: (current, input) => base.restart(current, input),
  markUploaded: (id, upload) => base.markUploaded(id, upload),
  markEmailed: (id, delivery) => base.markEmailed(id, delivery),
  markEmailDelayed: (id, error) => base.markEmailDelayed(id, error),
  markFailed: (id, error) => base.markFailed(id, error),
  countIssued: (eventCode) => base.countIssued(eventCode),
  ...overrides,
});
