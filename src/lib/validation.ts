/**
 * Validation rules shared by the browser and the server, so client and server validation cannot drift apart (FE-6).
 * The rules of an operations log are `validateLogInput()` below.
 *
 * Everything in this module is pure: no DOM, no Node APIs.
 */
import { fieldError } from './errors';
import type { FieldError } from './errors';
import {
  DEFAULT_GALAXY, canonicalGalaxy, isEventType, isGalacticCoordinates, isIsoDate, isSignificance, splitNames,
} from './logFields';
import { parseUploadUrl } from './uploads';

export type { FieldError } from './errors';

export type ValidationResult<T> =
  | { ok: true; value: T; notices: FieldError[] }
  | { ok: false; errors: FieldError[]; notices: FieldError[] };

const UUID_V4_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** RFC 9562 version 4 UUID: version nibble `4`, variant bits `10xx` (DATA-6). */
export function isUuidV4(value: string): boolean {
  return UUID_V4_PATTERN.test(value);
}

/** An absolute `http:` or `https:` URL without credentials, normalized, or null (SEC-13). */
export function safeHttpUrl(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  try {
    const url = new URL(trimmed);
    return (url.protocol === 'http:' || url.protocol === 'https:') && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------ members (spec §9.4, §9.5; #6)

export const MEMBER_LIMITS = {
  username: { min: 3, max: 64 },
  password: { min: 12, max: 1024 },
  /** A Traveller name is a log's Reporting Traveller, so it has the same limit. */
  displayName: { max: 100 },
  /** AGT IAM's Traveller Name and password (IAM-6). */
  iam: { max: 42 },
} as const;

const MEMBER_USERNAME = /^[a-z0-9_.-]{3,64}$/;
const lengthOf = (value: string) => [...value].length;

/** Sign-in and the Members tab trim a username and lowercase it (MEM-3). */
export const normalizeMemberUsername = (username: string): string => username.trim().toLowerCase();

/** A local member's username (MEM-3): after trimming and lowercasing, `^[a-z0-9_.-]{3,64}$`. */
export function memberUsernameError(username: string, field = 'username'): FieldError | null {
  const value = normalizeMemberUsername(username);
  const { min, max } = MEMBER_LIMITS.username;
  if (!value) return fieldError(field, 'required', 'The username');
  if (value.length < min) return fieldError(field, 'too_short', 'The username', { min });
  if (value.length > max) return fieldError(field, 'too_long', 'The username', { max });
  if (!MEMBER_USERNAME.test(value)) return fieldError(field, 'invalid_format', 'The username');
  return null;
}

/** A member's new password: 12–1024 characters (AUTH-3). */
export function newPasswordError(password: string, field = 'password'): FieldError | null {
  const length = lengthOf(password);
  const { min, max } = MEMBER_LIMITS.password;
  if (!length) return fieldError(field, 'required', 'The password');
  if (length < min) return fieldError(field, 'too_short', 'The password', { min });
  if (length > max) return fieldError(field, 'too_long', 'The password', { max });
  return null;
}

/** A local member's Traveller name, trimmed: 1–100 characters, not starting with `=` (it goes into the CSV). */
export function displayNameError(displayName: string, field = 'displayName'): FieldError | null {
  const value = displayName.trim();
  if (!value) return fieldError(field, 'required', 'The Traveller name');
  if (lengthOf(value) > MEMBER_LIMITS.displayName.max) return fieldError(field, 'too_long', 'The Traveller name', { max: MEMBER_LIMITS.displayName.max });
  if (value.startsWith('=')) return fieldError(field, 'starts_with_equals', 'The Traveller name');
  return null;
}

/**
 * AGT sign-in's Traveller Name or password (IAM-6): 1–42 code points, no control characters (so no CR or LF). Never
 * trimmed: the values go to AGT IAM unchanged.
 */
export function iamCredentialError(value: string, field: 'travellerName' | 'password'): FieldError | null {
  const label = field === 'travellerName' ? 'The Traveller Name' : 'The password';
  if (!value) return fieldError(field, 'required', label);
  if (lengthOf(value) > MEMBER_LIMITS.iam.max) return fieldError(field, 'too_long', label, { max: MEMBER_LIMITS.iam.max });
  if (/\p{Cc}/u.test(value)) return fieldError(field, 'invalid_format', label);
  return null;
}

/** The errors among several checks. */
export const errorsOf = (...errors: (FieldError | null)[]): FieldError[] => errors.filter((error): error is FieldError => error !== null);

// ------------------------------------------------------------------ operations logs (docs/PLAN.md §4)


/** Limits of a log's fields, in Unicode code points. The body's 1,500 is the Google Form's limit. */
export const LOG_LIMITS = {
  title: 200,
  body: 1500,
  place: 200,
  traveller: 100,
  names: 1000,
  link: 2000,
  links: 5,
  images: 3,
  caption: 200,
} as const;

/** The title the form asked for: 4–6 words. Outside it is only a notice. */
export const TITLE_WORDS = { min: 4, max: 6 } as const;

export interface LogImageInput { url: string; caption: string; credit: string }

/** A log as authors write it. Status, order and timestamps are the server's. */
export interface LogInput {
  title: string;
  body: string;
  startDate: string;
  endDate: string;
  significance: string;
  eventType: string;
  galaxy: string;
  region: string;
  system: string;
  planet: string;
  coordinates: string;
  planetIndex: number | null;
  reportingTraveller: string;
  mentionedTravellers: string;
  mentionedCivilizations: string;
  links: string[];
  images: LogImageInput[];
}

/** Fields a draft may leave empty (#9); the start date is always needed (the form fills in today). */
export const DRAFT_OPTIONAL_FIELDS: readonly string[] = ['title', 'body', 'significance', 'eventType', 'reportingTraveller'];

/** English field labels for the messages the server sends; the browser shows its own translated labels. */
const LOG_LABELS: Record<string, string> = {
  title: 'The title', body: 'The text', startDate: 'The start date', endDate: 'The end date', significance: 'The significance',
  eventType: 'The event type', galaxy: 'The galaxy', region: 'The region', system: 'The system', planet: 'The planet',
  coordinates: 'The galactic coordinates', planetIndex: 'The planet index', reportingTraveller: 'The reporting traveller',
  mentionedTravellers: 'The mentioned travellers', mentionedCivilizations: 'The mentioned civilizations', links: 'The links',
  images: 'The images',
};

const codePoints = (value: string) => [...value].length;
const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');

/**
 * Checks and normalizes a log (FE-6: the browser runs the same rules). Text is trimmed; empty links and empty images
 * are dropped. A title, name or caption may not start with `=`, so the published CSV never carries a spreadsheet formula
 * (docs/PLAN.md §5). A title outside 4–6 words is a notice, never an error.
 */
export function validateLogInput(raw: Record<string, unknown>, options: { draft?: boolean } = {}): ValidationResult<LogInput> {
  const errors: FieldError[] = [];
  // A draft (#9) may leave these empty until it is submitted; what it does fill in must still be valid.
  const mayBeEmpty = (field: string) => options.draft === true && DRAFT_OPTIONAL_FIELDS.includes(field);
  const notices: FieldError[] = [];
  const fail = (field: string, code: Parameters<typeof fieldError>[1], params?: Record<string, number>) => {
    const base = field.split('.')[0];
    errors.push(fieldError(field, code, LOG_LABELS[base] ?? field, params));
  };
  const required = (field: string, value: string, max: number) => {
    if (!value) { if (!mayBeEmpty(field)) fail(field, 'required'); }
    else if (codePoints(value) > max) fail(field, 'too_long', { max });
  };
  const optional = (field: string, value: string, max: number) => {
    if (codePoints(value) > max) fail(field, 'too_long', { max });
  };
  const noFormula = (field: string, value: string) => {
    if (value.startsWith('=')) fail(field, 'starts_with_equals');
  };

  const input: LogInput = {
    title: text(raw.title),
    body: typeof raw.body === 'string' ? raw.body.replace(/\r\n?/g, '\n').trim() : '',
    startDate: text(raw.startDate),
    endDate: text(raw.endDate),
    significance: text(raw.significance),
    eventType: text(raw.eventType),
    galaxy: text(raw.galaxy) || DEFAULT_GALAXY,
    region: text(raw.region),
    system: text(raw.system),
    planet: text(raw.planet),
    coordinates: text(raw.coordinates).toUpperCase(),
    planetIndex: raw.planetIndex === null || raw.planetIndex === undefined || raw.planetIndex === '' ? null : Number(raw.planetIndex),
    reportingTraveller: text(raw.reportingTraveller),
    mentionedTravellers: splitNames(text(raw.mentionedTravellers)).join(', '),
    mentionedCivilizations: splitNames(text(raw.mentionedCivilizations)).join(', '),
    links: (Array.isArray(raw.links) ? raw.links : []).map(text).filter(Boolean),
    images: (Array.isArray(raw.images) ? raw.images : [])
      .map((image) => (typeof image === 'object' && image !== null ? image as Record<string, unknown> : {}))
      .map((image) => ({ url: text(image.url), caption: text(image.caption), credit: text(image.credit) }))
      .filter((image) => image.url || image.caption || image.credit),
  };

  required('title', input.title, LOG_LIMITS.title);
  noFormula('title', input.title);
  required('body', input.body, LOG_LIMITS.body);
  if (!input.startDate) fail('startDate', 'required');
  else if (!isIsoDate(input.startDate)) fail('startDate', 'invalid_format');
  if (input.endDate) {
    if (!isIsoDate(input.endDate)) fail('endDate', 'invalid_format');
    else if (isIsoDate(input.startDate) && input.endDate < input.startDate) fail('endDate', 'end_before_start');
  }
  if (!input.significance) { if (!mayBeEmpty('significance')) fail('significance', 'required'); }
  else if (!isSignificance(input.significance)) fail('significance', 'not_allowed');
  if (!input.eventType) { if (!mayBeEmpty('eventType')) fail('eventType', 'required'); }
  else if (!isEventType(input.eventType)) fail('eventType', 'not_allowed');
  const galaxy = canonicalGalaxy(input.galaxy);
  if (galaxy) input.galaxy = galaxy;
  else fail('galaxy', 'not_allowed');
  for (const field of ['region', 'system', 'planet'] as const) optional(field, input[field], LOG_LIMITS.place);
  if (input.coordinates && !isGalacticCoordinates(input.coordinates)) fail('coordinates', 'invalid_format');
  if (input.planetIndex !== null && !(Number.isInteger(input.planetIndex) && input.planetIndex >= 0 && input.planetIndex <= 15)) {
    fail('planetIndex', 'out_of_range', { min: 0, max: 15 });
  }
  required('reportingTraveller', input.reportingTraveller, LOG_LIMITS.traveller);
  for (const field of ['reportingTraveller', 'mentionedTravellers', 'mentionedCivilizations'] as const) noFormula(field, input[field]);
  optional('mentionedTravellers', input.mentionedTravellers, LOG_LIMITS.names);
  optional('mentionedCivilizations', input.mentionedCivilizations, LOG_LIMITS.names);
  if (input.links.length > LOG_LIMITS.links) fail('links', 'too_many', { max: LOG_LIMITS.links });
  input.links.forEach((link, index) => {
    if (codePoints(link) > LOG_LIMITS.link) fail(`links.${index}`, 'too_long', { max: LOG_LIMITS.link });
    else if (!safeHttpUrl(link)) fail(`links.${index}`, 'invalid_url');
  });
  if (input.images.length > LOG_LIMITS.images) fail('images', 'too_many', { max: LOG_LIMITS.images });
  input.images.forEach((image, index) => {
    // An image is a web address, or an upload on this app (`/uploads/<id>.<ext>`, #10; the server checks it exists).
    if (image.url && (codePoints(image.url) > LOG_LIMITS.link || !(safeHttpUrl(image.url) || parseUploadUrl(image.url)))) fail(`images.${index}.url`, 'invalid_url');
    for (const key of ['caption', 'credit'] as const) {
      if (codePoints(image[key]) > LOG_LIMITS.caption) fail(`images.${index}.${key}`, 'too_long', { max: LOG_LIMITS.caption });
      noFormula(`images.${index}.${key}`, image[key]);
    }
  });

  const words = input.title.split(/\s+/).filter(Boolean).length;
  if (input.title && (words < TITLE_WORDS.min || words > TITLE_WORDS.max)) {
    notices.push(fieldError('title', 'word_count', LOG_LABELS.title, { min: TITLE_WORDS.min, max: TITLE_WORDS.max, count: words }));
  }
  return errors.length > 0 ? { ok: false, errors, notices } : { ok: true, value: input, notices };
}
