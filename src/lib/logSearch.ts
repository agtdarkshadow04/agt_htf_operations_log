/**
 * Search and filters of the feed (#13, docs/PLAN.md §6.2): the query parameters, shared by the address bar (FE-4) and
 * `GET /api/logs`, their checks (FE-6: the browser runs the same rules), and the full-text query for FTS5.
 */
import { fieldError } from './errors';
import type { FieldError } from './errors';
import { EVENT_TYPES, SIGNIFICANCES, canonicalGalaxy, isIsoDate } from './logFields';

/** Every filter, as text: empty means "any". */
export interface LogFilters {
  /** Words searched in the title, text, places and names. */
  q: string;
  eventType: string;
  significance: string;
  galaxy: string;
  region: string;
  system: string;
  /** Reported by or mentioning this traveller. */
  traveller: string;
  civilization: string;
  /** Logs that start on or after this date (`YYYY-MM-DD`). */
  from: string;
  /** Logs that start on or before this date. */
  to: string;
}

/** The parameter names, in the order the address bar shows them. */
export const FILTER_KEYS = ['q', 'eventType', 'significance', 'galaxy', 'region', 'system', 'traveller', 'civilization', 'from', 'to'] as const satisfies readonly (keyof LogFilters)[];

export const SEARCH_LIMITS = { q: 200, name: 100 } as const;

export const emptyFilters = (): LogFilters => ({
  q: '', eventType: '', significance: '', galaxy: '', region: '', system: '', traveller: '', civilization: '', from: '', to: '',
});

/** The filters of a query string (`?q=…&galaxy=…`); unknown parameters are ignored. */
export function filtersFromSearch(search: string): LogFilters {
  const params = new URLSearchParams(search);
  const filters = emptyFilters();
  for (const key of FILTER_KEYS) filters[key] = params.get(key)?.trim() ?? '';
  return filters;
}

/** The set filters as query parameters, in `FILTER_KEYS` order; empty ones are left out. */
export function filterParams(filters: LogFilters): URLSearchParams {
  const params = new URLSearchParams();
  for (const key of FILTER_KEYS) if (filters[key].trim()) params.set(key, filters[key].trim());
  return params;
}

/** The feed's address for these filters: `/` when none is set. */
export function feedHref(filters: LogFilters): string {
  const query = filterParams(filters).toString();
  return query ? `?${query}` : '/';
}

export const hasFilters = (filters: LogFilters): boolean => FILTER_KEYS.some((key) => filters[key].trim() !== '');

const LABELS: Record<keyof LogFilters, string> = {
  q: 'The search', eventType: 'The event type', significance: 'The significance', galaxy: 'The galaxy', region: 'The region',
  system: 'The system', traveller: 'The traveller', civilization: 'The civilization', from: 'The first date', to: 'The last date',
};

/**
 * Checks and normalizes filters: event type and significance from their lists, the galaxy's canonical spelling, real
 * dates with `from` not after `to`, and length limits. Text is trimmed.
 */
export function validateLogFilters(raw: Partial<Record<keyof LogFilters, unknown>>):
  { ok: true; value: LogFilters } | { ok: false; errors: FieldError[] } {
  const value = emptyFilters();
  for (const key of FILTER_KEYS) value[key] = typeof raw[key] === 'string' ? (raw[key] as string).trim() : '';
  const errors: FieldError[] = [];
  const fail = (key: keyof LogFilters, code: Parameters<typeof fieldError>[1], params?: Record<string, number>) =>
    errors.push(fieldError(key, code, LABELS[key], params));
  if ([...value.q].length > SEARCH_LIMITS.q) fail('q', 'too_long', { max: SEARCH_LIMITS.q });
  for (const key of ['region', 'system', 'traveller', 'civilization'] as const) {
    if ([...value[key]].length > SEARCH_LIMITS.name) fail(key, 'too_long', { max: SEARCH_LIMITS.name });
  }
  if (value.eventType && !(EVENT_TYPES as readonly string[]).includes(value.eventType)) fail('eventType', 'not_allowed');
  if (value.significance && !(SIGNIFICANCES as readonly string[]).includes(value.significance)) fail('significance', 'not_allowed');
  if (value.galaxy) {
    const galaxy = canonicalGalaxy(value.galaxy);
    if (galaxy) value.galaxy = galaxy;
    else fail('galaxy', 'not_allowed');
  }
  for (const key of ['from', 'to'] as const) if (value[key] && !isIsoDate(value[key])) fail(key, 'invalid_format');
  if (value.from && value.to && isIsoDate(value.from) && isIsoDate(value.to) && value.to < value.from) fail('to', 'end_before_start');
  return errors.length > 0 ? { ok: false, errors } : { ok: true, value };
}

/** At most this many words of a search are used. */
export const MAX_SEARCH_WORDS = 12;

/**
 * The FTS5 query of a search: its words (letters and digits; everything else separates them), each quoted and matched
 * as a prefix, all required. Null when the search has no word. Quoting keeps FTS5 syntax (`OR`, `NEAR`, `*`, `"`) out of
 * users' hands.
 */
export function ftsQuery(q: string): string | null {
  const words = q.normalize('NFKC').split(/[^\p{L}\p{N}]+/u).filter(Boolean).slice(0, MAX_SEARCH_WORDS);
  return words.length > 0 ? words.map((word) => `"${word}"*`).join(' ') : null;
}

/** A traveller's or a civilization's page (#14): the feed filtered by that name alone. */
export type NamePage = { kind: 'traveller' | 'civilization'; name: string };

/** The name page these filters show, or null when other filters are set too (then it is a search). */
export function namePageOf(filters: LogFilters): NamePage | null {
  const set = FILTER_KEYS.filter((key) => filters[key].trim() !== '');
  if (set.length !== 1) return null;
  const [key] = set;
  return key === 'traveller' || key === 'civilization' ? { kind: key, name: filters[key].trim() } : null;
}

/** The filters of a name's page. */
export const nameFilters = (page: NamePage): LogFilters => ({ ...emptyFilters(), [page.kind]: page.name });
