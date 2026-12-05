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
  /** AGT sign-in (IAM-1): `signIn` while it is on and configured. */
  iam: { signIn: boolean };
  /** The Atom feed (#15), served while `site.publicUrl` is set. */
  atomFeed: boolean;
  /** Image uploads (#10): `enabled` while `site.publicUrl` is set. */
  uploads: { enabled: boolean; maxImageBytes: number };
  /** Discord announcements (#36): `available` while they are on and configured, so publish actions offer Notify Discord. */
  discord: { available: boolean };
}

/** Discord announcements' status (#36): whether they are on, can work, and what is missing. */
export interface DiscordStatus {
  enabled: boolean;
  available: boolean;
  missing: ('webhookUrl' | 'publicUrl')[];
}

/** `GET /api/admin/discord`: the status with the announcements by status. */
export interface DiscordAdminStatus extends DiscordStatus {
  announcements: { pending: number; sent: number; failed: number };
}

// ------------------------------------------------------------------ members (spec §9.4, #6)

/** Member roles, least powerful first (MEM-1): Travellers write logs, Archivists also review and publish them. */
export const MEMBER_ROLES = ['Traveller', 'Archivist', 'Manager'] as const;
export type MemberRole = (typeof MEMBER_ROLES)[number];

export const isMemberRole = (value: unknown): value is MemberRole => (MEMBER_ROLES as readonly unknown[]).includes(value);

/** True when `role` is `minimum` or more powerful. The server authorizes every member route with it (MEM-1). */
export function roleAtLeast(role: MemberRole, minimum: MemberRole): boolean {
  return MEMBER_ROLES.indexOf(role) >= MEMBER_ROLES.indexOf(minimum);
}

export type AuthSource = 'local' | 'agt_iam';

/** The signed-in member (MEM-6). An AGT member's `username` is their Traveller Name. */
export interface MemberSession {
  id: string;
  username: string;
  /** The member's Traveller name: the Reporting Traveller of their logs. */
  displayName: string;
  role: MemberRole;
  authSource: AuthSource;
}

/** A member as the Admin sees them (MEM-7). */
export interface AdminMember extends MemberSession {
  isActive: boolean;
  /** AGT members only (IAM-7). */
  agtTravellerId: string | null;
  iamPermission: string | null;
  createdAt: string;
  updatedAt: string;
}

/** AGT sign-in's status for the Admin (IAM-1). */
export interface IamStatus {
  enabled: boolean;
  available: boolean;
  missing: ('baseUrl' | 'appId' | 'apiKey')[];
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
  /** The planet's index in its system (0–15), the portal code's first digit (#17); null when not given. */
  planetIndex: number | null;
  reportingTraveller: string;
  mentionedTravellers: string[];
  mentionedCivilizations: string[];
  links: string[];
  images: ApiLogImage[];
  /** When the log was published (ISO 8601 UTC). */
  publishedAt: string;
}

// ------------------------------------------------------------------ writing and review (#9)

export interface LogEventView {
  id: string;
  actorType: 'member' | 'admin' | 'import';
  actorName: string;
  action: string;
  note: string;
  createdAt: string;
}

/** A log as its author, Archivists and the Admin see it (`GET /api/member/logs/{id}`). */
export interface MemberLog {
  id: string;
  status: 'draft' | 'submitted' | 'changes_requested' | 'published' | 'rejected' | 'unpublished';
  version: number;
  authorId: string | null;
  authorName: string | null;
  imported: boolean;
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
  images: ApiLogImage[];
  sortKey: number | null;
  submittedAt: string | null;
  publishedAt: string | null;
  /** When the log was first published (#36); null while it never was. */
  firstPublishedAt: string | null;
  createdAt: string;
  updatedAt: string;
  events: LogEventView[];
  /** The open revision of a published log (#9), or null. */
  revision: LogRevisionView | null;
  actions: string[];
}

/** A log's content as a revision proposes it. */
export type LogContentView = Pick<MemberLog, 'title' | 'body' | 'startDate' | 'endDate' | 'significance' | 'eventType' | 'galaxy'
  | 'region' | 'system' | 'planet' | 'coordinates' | 'planetIndex' | 'reportingTraveller' | 'mentionedTravellers'
  | 'mentionedCivilizations' | 'links' | 'images'>;

export interface LogRevisionView {
  id: string;
  status: 'submitted' | 'changes_requested';
  version: number;
  authorName: string;
  content: LogContentView;
  submittedAt: string;
  updatedAt: string;
}

export interface MemberLogCounts {
  changesRequested: number;
  review: number | null;
}
