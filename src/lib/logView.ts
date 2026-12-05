/** Pure helpers for showing operations logs (#7): dates in the reader's language, excerpts, places, deep links. */
import { isIsoDate } from './logFields';
import { isUuidV4 } from './validation';

/**
 * A `YYYY-MM-DD` date in the reader's language (I18N-5). Log dates are days, not instants, so they are formatted in UTC
 * and never shift with the reader's time zone.
 */
export function formatLogDate(isoDate: string, locale: string): string {
  if (!isIsoDate(isoDate)) return isoDate;
  const [year, month, day] = isoDate.split('-').map(Number);
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(Date.UTC(year, month - 1, day)));
}

/** The start of a log's text for a card: its first paragraph, cut at a word boundary with an ellipsis. */
export function logExcerpt(body: string, maxLength = 240): string {
  const first = body.split(/\n\s*\n/)[0].replace(/\s+/g, ' ').trim();
  const characters = [...first];
  if (characters.length <= maxLength) return first;
  const cut = characters.slice(0, maxLength).join('');
  const space = cut.lastIndexOf(' ');
  return `${(space > maxLength * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,.;:]+$/, '')}…`;
}

/** Where a log happened, from the galaxy down: the parts it names, in order. */
export function logPlaces(log: { galaxy: string; region: string; system: string; planet: string }): string[] {
  return [log.galaxy, log.region, log.system, log.planet].map((part) => part.trim()).filter(Boolean);
}

/** The deep link of a log page (FE-4). */
export const logHref = (id: string): string => `?log=${encodeURIComponent(id)}`;

/** The log a URL's query string opens, or null for the feed. */
export function logIdFromSearch(search: string): string | null {
  const id = new URLSearchParams(search).get('log')?.trim().toLowerCase() ?? '';
  return isUuidV4(id) ? id : null;
}

/**
 * The pages besides the feed and a log (FE-4): the member sign-in (MEM-8), writing and review (#9), the timeline (#16),
 * statistics (#18), and the Managers' Manage page (#44).
 */
export const PAGE_NAMES = ['login', 'write', 'my-logs', 'review', 'manage', 'timeline', 'stats'] as const;
export type PageName = (typeof PAGE_NAMES)[number];

/** `?page=<name>`, and for the write page the log being edited: `?page=write&id=<id>`. */
export function pageHref(page: PageName, id?: string): string {
  return id ? `?page=${page}&id=${encodeURIComponent(id)}` : `?page=${page}`;
}

export function pageFromSearch(search: string): PageName | null {
  const page = new URLSearchParams(search).get('page');
  return (PAGE_NAMES as readonly string[]).includes(page ?? '') ? page as PageName : null;
}

/** The log a page is about (`?page=write&id=<id>`), or null. */
export function pageIdFromSearch(search: string): string | null {
  const id = new URLSearchParams(search).get('id');
  return id && isUuidV4(id) ? id.toLowerCase() : null;
}

/** A timestamp in the reader's language, at their chosen UTC offset (I18N-5). */
export function formatTimestamp(iso: string, locale: string, offsetMinutes: number): string {
  const time = Date.parse(iso);
  if (Number.isNaN(time)) return iso;
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }).format(new Date(time + offsetMinutes * 60_000));
}
