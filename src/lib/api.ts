/** Shapes of the JSON API shared by the server and the browser. */
import type { ErrorParams, FieldError } from './errors';

/** What the public pages need from the settings (CFG-10). */
export interface PublicSettings {
  siteTitle: string;
  supportUrl: string;
  /** The AGT History App (`site.historyAppUrl`). */
  historyAppUrl: string;
  /** The footer's "Maintained by" name; empty hides the credit. */
  maintainerName: string;
  maintainerUrl: string;
  /** The main HTF website (`site.htfUrl`). */
  htfUrl: string;
}

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

export interface ApiErrorBody {
  error: string;
  message: string;
  fields?: FieldError[];
  /** Values the message needs, e.g. `{ retryAfterSeconds }` for `maintenance` (API-6). */
  params?: ErrorParams;
}

/** An image of a log: a URL (later also an upload, #10), with its caption and credit. */
export interface ApiLogImage {
  url: string;
  caption: string;
  credit: string;
}

/** A published operations log as the public sees it (API-3): no status, order, author or review data. */
export interface ApiLog {
  id: string;
  title: string;
  body: string;
  /** `YYYY-MM-DD`. */
  startDate: string;
  /** `YYYY-MM-DD`, or empty. */
  endDate: string;
  significance: string;
  eventType: string;
  galaxy: string;
  region: string;
  system: string;
  planet: string;
  /** `XXXX:XXXX:XXXX:XXXX`, or empty. */
  coordinates: string;
  reportingTraveller: string;
  mentionedTravellers: string[];
  mentionedCivilizations: string[];
  links: string[];
  images: ApiLogImage[];
  /** When the log was published (ISO 8601 UTC). */
  publishedAt: string;
}
