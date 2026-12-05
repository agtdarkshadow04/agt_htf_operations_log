/** All SQL of the main database (SRV-4), parameterized. Every function that writes calls `assertDataWrite()` (BAK-8). */
import { randomUUID } from 'node:crypto';
import type { AdminMember, ApiLog, ApiLogImage, AuthSource, MemberRole, MemberSession } from '../src/lib/api';
import { normalizeName, splitNames } from '../src/lib/logFields';
import { parseUploadUrl } from '../src/lib/uploads';
import { emptyFilters, ftsQuery } from '../src/lib/logSearch';
import type { LogFilters } from '../src/lib/logSearch';
import type { UploadExtension, UploadMimeType } from '../src/lib/uploads';
import type { CsvLog } from '../src/lib/processedLogsCsv';
import type { Db } from './db';
import { assertDataWrite } from './dataWrite';

const now = () => new Date().toISOString();

// ---------------------------------------------------------------- settings

export function getSettingRows(db: Db): Map<string, unknown> {
  const rows = db.prepare('SELECT key, value FROM settings').all() as { key: string; value: string }[];
  const settings = new Map<string, unknown>();
  for (const row of rows) {
    try {
      settings.set(row.key, JSON.parse(row.value));
    } catch {
      // Ignore corrupt values; the default applies.
    }
  }
  return settings;
}

export function setSetting(db: Db, key: string, value: unknown): void {
  assertDataWrite('setSetting()');
  const timestamp = now();
  db.prepare(`INSERT INTO settings (key, value, created_at, updated_at) VALUES (?, ?, ?, ?)
    ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`)
    .run(key, JSON.stringify(value), timestamp, timestamp);
}

export function deleteSetting(db: Db, key: string): void {
  assertDataWrite('deleteSetting()');
  db.prepare('DELETE FROM settings WHERE key = ?').run(key);
}

// ---------------------------------------------------------------- admin & sessions

export interface AdminRow { username: string; password_hash: string }

export function getAdmin(db: Db): AdminRow | null {
  return (db.prepare('SELECT username, password_hash FROM admin WHERE id = 1').get() as AdminRow | undefined) ?? null;
}

/** Creates the single admin account. Returns false if one already exists. */
export function createAdmin(db: Db, username: string, passwordHash: string): boolean {
  assertDataWrite('createAdmin()');
  const timestamp = now();
  return db.prepare(`INSERT OR IGNORE INTO admin (id, username, password_hash, created_at, updated_at)
    VALUES (1, ?, ?, ?, ?)`).run(username, passwordHash, timestamp, timestamp).changes > 0;
}

export function updateAdminPassword(db: Db, passwordHash: string): void {
  assertDataWrite('updateAdminPassword()');
  db.prepare('UPDATE admin SET password_hash = ?, updated_at = ? WHERE id = 1').run(passwordHash, now());
}

export function createSession(db: Db, tokenHash: string, ttlHours: number): string {
  const created = new Date();
  const expires = new Date(created.getTime() + ttlHours * 3600_000).toISOString();
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(created.toISOString());
  db.prepare('INSERT INTO sessions (token_hash, created_at, expires_at) VALUES (?, ?, ?)')
    .run(tokenHash, created.toISOString(), expires);
  return expires;
}

/** The expiry of a valid session, or null. */
export function sessionExpiry(db: Db, tokenHash: string): string | null {
  const row = db.prepare('SELECT expires_at FROM sessions WHERE token_hash = ? AND expires_at > ?').get(tokenHash, now()) as
    { expires_at: string } | undefined;
  return row?.expires_at ?? null;
}

export function sessionValid(db: Db, tokenHash: string): boolean {
  return db.prepare('SELECT 1 FROM sessions WHERE token_hash = ? AND expires_at > ?').get(tokenHash, now()) !== undefined;
}

export function deleteSession(db: Db, tokenHash: string): void {
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
}

export function deleteAllSessions(db: Db): void {
  db.prepare('DELETE FROM sessions').run();
}

// ---------------------------------------------------------------- secrets

/** Stores a generated secret unless one with this name exists. Called at startup and after a restore only (SEC-8). */
export function createSecretIfMissing(db: Db, name: string, create: () => string): boolean {
  assertDataWrite('createSecretIfMissing()');
  if (getSecret(db, name) !== null) return false;
  const timestamp = now();
  return db.prepare('INSERT OR IGNORE INTO app_secrets (name, value, created_at, updated_at) VALUES (?, ?, ?, ?)')
    .run(name, create(), timestamp, timestamp).changes > 0;
}

export function getSecret(db: Db, name: string): string | null {
  return (db.prepare('SELECT value FROM app_secrets WHERE name = ?').get(name) as { value: string } | undefined)?.value ?? null;
}

// ---------------------------------------------------------------- operations logs (#7)

import type { LogStatus } from '../src/lib/logRules';
export type { LogStatus };

/**
 * A log as stored. Links and images keep their positions (1-based, in array order), so a log imported from the sheet
 * can keep an empty Link 1 or Image 1 next to a filled one; authors' input has none (validateLogInput() drops them).
 */
export interface StoredLog {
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
  status: LogStatus;
  sortKey: number | null;
  submittedAt: string | null;
  publishedAt: string | null;
  /** The sheet row an imported log came from (#11); null for logs written in the app. */
  importKey?: string | null;
  /** The member who wrote it (#9); null for imported logs and when the member is deleted. */
  authorId?: string | null;
}

/** The content of a log an author or Archivist can change (#9). */
export type LogContent = Omit<StoredLog, 'status' | 'sortKey' | 'submittedAt' | 'publishedAt' | 'importKey' | 'authorId'>;

interface LogRow {
  id: string;
  title: string;
  body: string;
  start_date: string;
  end_date: string;
  significance: string;
  event_type: string;
  galaxy: string;
  region: string;
  system: string;
  planet: string;
  coordinates: string;
  planet_index: number | null;
  reporting_traveller: string;
  mentioned_travellers: string;
  mentioned_civilizations: string;
  published_at: string | null;
}

/** Writes the derived rows of a log: its names (for the traveller and civilization pages) and its search entry. */
function writeLogIndexes(db: Db, id: string, log: LogContent): void {
  db.prepare('DELETE FROM log_names WHERE log_id = ?').run(id);
  const insertName = db.prepare('INSERT OR IGNORE INTO log_names (log_id, kind, name, normalized_name) VALUES (?, ?, ?, ?)');
  const names: [string, string][] = [
    ...(log.reportingTraveller.trim() ? [['reporting_traveller', log.reportingTraveller.trim()] as [string, string]] : []),
    ...splitNames(log.mentionedTravellers).map((name) => ['mentioned_traveller', name] as [string, string]),
    ...splitNames(log.mentionedCivilizations).map((name) => ['civilization', name] as [string, string]),
  ];
  for (const [kind, name] of names) insertName.run(id, kind, name, normalizeName(name));
  db.prepare('DELETE FROM logs_fts WHERE log_id = ?').run(id);
  db.prepare('INSERT INTO logs_fts (log_id, title, body, places, names) VALUES (?, ?, ?, ?, ?)').run(
    id, log.title, log.body,
    [log.galaxy, log.region, log.system, log.planet].filter(Boolean).join(' '),
    names.map(([, name]) => name).join(' '),
  );
}

/** Stores a new log with its links, images and derived rows, in one transaction. Returns its ID. */
export function insertLog(db: Db, log: StoredLog): string {
  assertDataWrite('insertLog()');
  const id = randomUUID();
  const timestamp = now();
  db.transaction(() => {
    db.prepare(`INSERT INTO logs (id, status, title, body, start_date, end_date, significance, event_type, galaxy, region,
      system, planet, coordinates, planet_index, reporting_traveller, mentioned_travellers, mentioned_civilizations,
      sort_key, submitted_at, published_at, first_published_at, import_key, author_id, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      id, log.status, log.title, log.body, log.startDate, log.endDate, log.significance, log.eventType, log.galaxy,
      log.region, log.system, log.planet, log.coordinates, log.planetIndex, log.reportingTraveller,
      log.mentionedTravellers, log.mentionedCivilizations, log.sortKey, log.submittedAt, log.publishedAt, log.publishedAt, log.importKey ?? null,
      log.authorId ?? null, timestamp, timestamp,
    );
    writeLogChildren(db, id, log);
  })();
  return id;
}

/** Replaces a log's links, images and derived rows. Positions follow the array order (1-based). */
function writeLogChildren(db: Db, id: string, log: LogContent): void {
  db.prepare('DELETE FROM log_links WHERE log_id = ?').run(id);
  db.prepare('DELETE FROM log_images WHERE log_id = ?').run(id);
  const insertLink = db.prepare('INSERT INTO log_links (log_id, position, url) VALUES (?, ?, ?)');
  log.links.forEach((url, index) => insertLink.run(id, index + 1, url));
  const insertImage = db.prepare('INSERT INTO log_images (log_id, position, url, caption, credit, upload_id) VALUES (?, ?, ?, ?, ?, ?)');
  log.images.forEach((image, index) => insertImage.run(id, index + 1, image.url, image.caption, image.credit, parseUploadUrl(image.url)?.id ?? null));
  writeLogIndexes(db, id, log);
}

/**
 * Replaces a log's content at `version` (#9): false when the log changed meanwhile or does not exist. Status, order
 * and dates stay; the version goes up by one.
 */
export function updateLogContent(db: Db, id: string, version: number, log: LogContent): boolean {
  assertDataWrite('updateLogContent()');
  return db.transaction(() => {
    const changed = db.prepare(`UPDATE logs SET title = ?, body = ?, start_date = ?, end_date = ?, significance = ?,
      event_type = ?, galaxy = ?, region = ?, system = ?, planet = ?, coordinates = ?, planet_index = ?, reporting_traveller = ?,
      mentioned_travellers = ?, mentioned_civilizations = ?, version = version + 1, updated_at = ? WHERE id = ? AND version = ?`).run(
      log.title, log.body, log.startDate, log.endDate, log.significance, log.eventType, log.galaxy, log.region, log.system,
      log.planet, log.coordinates, log.planetIndex, log.reportingTraveller, log.mentionedTravellers, log.mentionedCivilizations,
      now(), id, version,
    ).changes > 0;
    if (changed) writeLogChildren(db, id, log);
    return changed;
  })();
}

/** Changes a log's status at `version` (#9), with the dates and order that go with it; false when it changed meanwhile. */
export function updateLogStatus(db: Db, id: string, version: number, change: {
  status: LogStatus; sortKey?: number | null; submittedAt?: string | null; publishedAt?: string | null;
}): boolean {
  assertDataWrite('updateLogStatus()');
  // A publication sets `first_published_at` once (#36): republishing keeps the first.
  return db.prepare(`UPDATE logs SET status = ?, sort_key = coalesce(sort_key, ?), submitted_at = coalesce(?, submitted_at),
    published_at = CASE WHEN ? THEN ? ELSE published_at END, first_published_at = coalesce(first_published_at, ?),
    version = version + 1, updated_at = ? WHERE id = ? AND version = ?`).run(
    change.status, change.sortKey ?? null, change.submittedAt ?? null, change.publishedAt !== undefined ? 1 : 0,
    change.publishedAt ?? null, change.publishedAt ?? null, now(), id, version,
  ).changes > 0;
}

/** True while a log has never been published (#36): its next publication is its first. */
export function isFirstPublication(db: Db, id: string): boolean {
  const row = db.prepare('SELECT first_published_at FROM logs WHERE id = ?').get(id) as { first_published_at: string | null } | undefined;
  return row !== undefined && row.first_published_at === null;
}

// ---------------------------------------------------------------- Discord announcements (#36)

export type AnnouncementStatus = 'pending' | 'sent' | 'failed';

export interface Announcement {
  id: string;
  logId: string;
  status: AnnouncementStatus;
  attempts: number;
  nextAttemptAt: string;
  lastError: string;
}

/** Queues the announcement of a log's first publication, in the publication's own transaction. */
export function insertAnnouncement(db: Db, logId: string): string {
  assertDataWrite('insertAnnouncement()');
  const id = randomUUID();
  const timestamp = now();
  db.prepare(`INSERT INTO log_announcements (id, log_id, status, attempts, next_attempt_at, last_error, created_at, updated_at)
    VALUES (?, ?, 'pending', 0, ?, '', ?, ?)`).run(id, logId, timestamp, timestamp, timestamp);
  return id;
}

/** The pending announcements due at `at`, oldest first. */
export function dueAnnouncements(db: Db, at: string, limit: number): Announcement[] {
  return (db.prepare(`SELECT id, log_id, status, attempts, next_attempt_at, last_error FROM log_announcements
    WHERE status = 'pending' AND next_attempt_at <= ? ORDER BY next_attempt_at, created_at, id LIMIT ?`).all(at, limit) as {
    id: string; log_id: string; status: AnnouncementStatus; attempts: number; next_attempt_at: string; last_error: string;
  }[]).map((row) => ({
    id: row.id, logId: row.log_id, status: row.status, attempts: row.attempts, nextAttemptAt: row.next_attempt_at, lastError: row.last_error,
  }));
}

/** Records an attempt: sent, failed for good, or pending again at `nextAttemptAt`. Only a pending row changes. */
export function recordAnnouncementAttempt(db: Db, id: string, change: { status: AnnouncementStatus; error: string; nextAttemptAt?: string }): void {
  assertDataWrite('recordAnnouncementAttempt()');
  db.prepare(`UPDATE log_announcements SET status = ?, attempts = attempts + 1, last_error = ?,
    next_attempt_at = coalesce(?, next_attempt_at), updated_at = ? WHERE id = ? AND status = 'pending'`)
    .run(change.status, change.error, change.nextAttemptAt ?? null, now(), id);
}

/** Drops an announcement whose log is no longer published: it is never sent. */
export function deleteAnnouncement(db: Db, id: string): void {
  assertDataWrite('deleteAnnouncement()');
  db.prepare('DELETE FROM log_announcements WHERE id = ?').run(id);
}

/** Announcements per status, for the Settings tab. */
export function announcementCounts(db: Db): Record<AnnouncementStatus, number> {
  const counts: Record<AnnouncementStatus, number> = { pending: 0, sent: 0, failed: 0 };
  for (const row of db.prepare('SELECT status, count(*) AS n FROM log_announcements GROUP BY status').all() as { status: AnnouncementStatus; n: number }[]) {
    counts[row.status] = row.n;
  }
  return counts;
}

/** Deletes a log at `version`, with its links, images, names, history and search entry; false when it changed meanwhile. */
export function deleteLog(db: Db, id: string, version: number): boolean {
  assertDataWrite('deleteLog()');
  return db.transaction(() => {
    const deleted = db.prepare('DELETE FROM logs WHERE id = ? AND version = ?').run(id, version).changes > 0;
    if (deleted) db.prepare('DELETE FROM logs_fts WHERE log_id = ?').run(id);
    return deleted;
  })();
}

// ---------------------------------------------------------------- log history (#9)

export type LogAction = 'imported' | 'created' | 'submitted' | 'withdrawn' | 'changes_requested' | 'resubmitted'
  | 'published' | 'rejected' | 'unpublished' | 'edited' | 'revision_submitted' | 'revision_changes_requested'
  | 'revision_accepted' | 'revision_rejected' | 'revision_withdrawn';

export interface LogEvent {
  id: string;
  actorType: 'member' | 'admin' | 'import';
  actorName: string;
  action: LogAction;
  note: string;
  createdAt: string;
}

export function insertLogEvent(db: Db, logId: string, event: { actorType: LogEvent['actorType']; actorId: string | null; actorName: string; action: LogAction; note?: string }): void {
  assertDataWrite('insertLogEvent()');
  db.prepare('INSERT INTO log_events (id, log_id, actor_type, actor_id, actor_name, action, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(randomUUID(), logId, event.actorType, event.actorId, event.actorName, event.action, event.note ?? '', now());
}

/** A log's history, oldest first. */
export function listLogEvents(db: Db, logId: string): LogEvent[] {
  return (db.prepare(`SELECT id, actor_type AS actorType, actor_name AS actorName, action, note, created_at AS createdAt
    FROM log_events WHERE log_id = ? ORDER BY created_at, rowid`).all(logId) as LogEvent[]);
}

// ---------------------------------------------------------------- members' view of logs (#9)

/** A log as its author, Archivists and the Admin see it: every field, its status, version and author. */
export interface MemberLogRecord extends LogContent {
  id: string;
  status: LogStatus;
  version: number;
  authorId: string | null;
  authorName: string | null;
  imported: boolean;
  sortKey: number | null;
  submittedAt: string | null;
  publishedAt: string | null;
  /** When the log was first published (#36), or null while it never was: its next publication is announced. */
  firstPublishedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

interface FullLogRow {
  id: string; status: LogStatus; version: number; author_id: string | null; author_name: string | null; import_key: string | null;
  title: string; body: string; start_date: string; end_date: string; significance: string; event_type: string; galaxy: string;
  region: string; system: string; planet: string; coordinates: string; planet_index: number | null; reporting_traveller: string;
  mentioned_travellers: string; mentioned_civilizations: string; sort_key: number | null; submitted_at: string | null;
  published_at: string | null; first_published_at: string | null; created_at: string; updated_at: string;
}

const FULL_LOG_SELECT = `SELECT logs.*, members.display_name AS author_name FROM logs LEFT JOIN members ON members.id = logs.author_id`;

function toMemberLog(db: Db, row: FullLogRow): MemberLogRecord {
  const links = (db.prepare('SELECT url FROM log_links WHERE log_id = ? ORDER BY position').all(row.id) as { url: string }[]).map((link) => link.url);
  const images = db.prepare('SELECT url, caption, credit FROM log_images WHERE log_id = ? ORDER BY position').all(row.id) as ApiLogImage[];
  return {
    id: row.id, status: row.status, version: row.version, authorId: row.author_id, authorName: row.author_name,
    imported: row.import_key !== null, title: row.title, body: row.body, startDate: row.start_date, endDate: row.end_date,
    significance: row.significance, eventType: row.event_type, galaxy: row.galaxy, region: row.region, system: row.system,
    planet: row.planet, coordinates: row.coordinates, planetIndex: row.planet_index, reportingTraveller: row.reporting_traveller,
    mentionedTravellers: row.mentioned_travellers, mentionedCivilizations: row.mentioned_civilizations, links, images,
    sortKey: row.sort_key, submittedAt: row.submitted_at, publishedAt: row.published_at,
    firstPublishedAt: row.first_published_at, createdAt: row.created_at, updatedAt: row.updated_at,
  };
}

export function getMemberLog(db: Db, id: string): MemberLogRecord | null {
  const row = db.prepare(`${FULL_LOG_SELECT} WHERE logs.id = ?`).get(id) as FullLogRow | undefined;
  return row ? toMemberLog(db, row) : null;
}

/** The position after a log in a member list: its sort time and ID (API-8). */
export interface MemberLogPosition { at: string; id: string }

/**
 * One page of logs for members (API-8): `mine`, a member's own logs, most recently changed first; `queue`, the review
 * queue, submitted logs, oldest submission first.
 */
export function listMemberLogs(db: Db, options: { scope: 'mine'; authorId: string } | { scope: 'queue' }, page: { limit: number; after: MemberLogPosition | null }):
  { items: MemberLogRecord[]; next: MemberLogPosition | null } {
  const mine = options.scope === 'mine';
  // The queue holds submitted logs and published logs with a submitted revision, each at the time it was submitted.
  const column = mine ? 'logs.updated_at' : "CASE WHEN logs.status = 'submitted' THEN logs.submitted_at ELSE log_revisions.submitted_at END";
  const join = mine ? '' : " LEFT JOIN log_revisions ON log_revisions.log_id = logs.id AND log_revisions.status = 'submitted'";
  const where = mine ? ['logs.author_id = ?'] : ["(logs.status = 'submitted' OR log_revisions.id IS NOT NULL)"];
  const values: (string | number)[] = mine ? [options.authorId] : [];
  if (page.after) {
    where.push(mine ? `(${column} < ? OR (${column} = ? AND logs.id < ?))` : `(${column} > ? OR (${column} = ? AND logs.id > ?))`);
    values.push(page.after.at, page.after.at, page.after.id);
  }
  const order = mine ? `${column} DESC, logs.id DESC` : `${column} ASC, logs.id ASC`;
  const rows = db.prepare(`SELECT logs.*, members.display_name AS author_name, ${column} AS list_at FROM logs
    LEFT JOIN members ON members.id = logs.author_id${join} WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT ?`)
    .all(...values, page.limit + 1) as (FullLogRow & { list_at: string })[];
  const items = rows.slice(0, page.limit).map((row) => toMemberLog(db, row));
  const lastRow = rows[Math.min(rows.length, page.limit) - 1];
  return { items, next: rows.length > page.limit && lastRow ? { at: lastRow.list_at, id: lastRow.id } : null };
}

/**
 * The Admin's Logs tab (#9): every log but drafts (private to their authors), last changed first, the ID breaking ties
 * (API-8), optionally of one status.
 */
export function listAdminLogs(db: Db, options: { status: LogStatus | null }, page: { limit: number; after: MemberLogPosition | null }):
  { items: MemberLogRecord[]; next: MemberLogPosition | null } {
  const where = ["logs.status <> 'draft'"];
  const values: (string | number)[] = [];
  if (options.status) { where.push('logs.status = ?'); values.push(options.status); }
  if (page.after) {
    where.push('(logs.updated_at < ? OR (logs.updated_at = ? AND logs.id < ?))');
    values.push(page.after.at, page.after.at, page.after.id);
  }
  const rows = db.prepare(`${FULL_LOG_SELECT} WHERE ${where.join(' AND ')} ORDER BY logs.updated_at DESC, logs.id DESC LIMIT ?`)
    .all(...values, page.limit + 1) as FullLogRow[];
  const items = rows.slice(0, page.limit).map((row) => toMemberLog(db, row));
  const last = items.at(-1);
  return { items, next: rows.length > page.limit && last ? { at: last.updatedAt, id: last.id } : null };
}

/** How many logs are in each status, drafts included (only their number), for the Admin's Logs tab. */
export function logStatusCounts(db: Db): Record<LogStatus, number> {
  const counts: Record<LogStatus, number> = { draft: 0, submitted: 0, changes_requested: 0, published: 0, rejected: 0, unpublished: 0 };
  for (const row of db.prepare('SELECT status, count(*) AS n FROM logs GROUP BY status').all() as { status: LogStatus; n: number }[]) counts[row.status] = row.n;
  return counts;
}

/** The header badges (#9): a member's logs and revisions waiting for them, and the review queue's size. */
export function memberLogCounts(db: Db, memberId: string): { changesRequested: number; submitted: number } {
  const count = (sql: string, ...values: string[]) => (db.prepare(sql).get(...values) as { n: number }).n;
  return {
    changesRequested: count("SELECT count(*) AS n FROM logs WHERE author_id = ? AND status = 'changes_requested'", memberId)
      + count("SELECT count(*) AS n FROM log_revisions WHERE author_id = ? AND status = 'changes_requested'", memberId),
    submitted: count("SELECT count(*) AS n FROM logs WHERE status = 'submitted'")
      + count("SELECT count(*) AS n FROM log_revisions WHERE status = 'submitted'"),
  };
}

// ---------------------------------------------------------------- revisions of published logs (#9)

export interface RevisionRecord {
  id: string;
  logId: string;
  authorType: 'member' | 'admin';
  authorId: string | null;
  authorName: string;
  content: LogContent;
  baseVersion: number;
  status: 'submitted' | 'changes_requested' | 'accepted' | 'rejected';
  version: number;
  submittedAt: string;
  createdAt: string;
  updatedAt: string;
}

interface RevisionRow {
  id: string; log_id: string; author_type: 'member' | 'admin'; author_id: string | null; author_name: string; content: string;
  base_version: number; status: RevisionRecord['status']; version: number; submitted_at: string; created_at: string; updated_at: string;
}

const toRevision = (row: RevisionRow): RevisionRecord => ({
  id: row.id, logId: row.log_id, authorType: row.author_type, authorId: row.author_id, authorName: row.author_name,
  content: JSON.parse(row.content) as LogContent, baseVersion: row.base_version, status: row.status, version: row.version,
  submittedAt: row.submitted_at, createdAt: row.created_at, updatedAt: row.updated_at,
});

/** A log's open revision (submitted or changes requested), or null. */
export function getOpenRevision(db: Db, logId: string): RevisionRecord | null {
  const row = db.prepare("SELECT * FROM log_revisions WHERE log_id = ? AND status IN ('submitted', 'changes_requested')").get(logId) as RevisionRow | undefined;
  return row ? toRevision(row) : null;
}

export function insertRevision(db: Db, input: { logId: string; authorType: 'member' | 'admin'; authorId: string | null; authorName: string; content: LogContent; baseVersion: number }): void {
  assertDataWrite('insertRevision()');
  const at = now();
  db.prepare(`INSERT INTO log_revisions (id, log_id, author_type, author_id, author_name, content, base_version, status, version,
    submitted_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'submitted', 1, ?, ?, ?)`)
    .run(randomUUID(), input.logId, input.authorType, input.authorId, input.authorName, JSON.stringify(input.content), input.baseVersion, at, at, at);
}

/** Replaces an open revision's content at `version`; it is submitted again. False when it changed meanwhile. */
export function updateRevisionContent(db: Db, id: string, version: number, content: LogContent, baseVersion: number): boolean {
  assertDataWrite('updateRevisionContent()');
  const at = now();
  return db.prepare(`UPDATE log_revisions SET content = ?, base_version = ?, status = 'submitted', submitted_at = CASE WHEN status = 'submitted' THEN submitted_at ELSE ? END,
    version = version + 1, updated_at = ? WHERE id = ? AND version = ? AND status IN ('submitted', 'changes_requested')`)
    .run(JSON.stringify(content), baseVersion, at, at, id, version).changes > 0;
}

/** Changes a revision's status at `version`; false when it changed meanwhile. */
export function updateRevisionStatus(db: Db, id: string, version: number, status: RevisionRecord['status']): boolean {
  assertDataWrite('updateRevisionStatus()');
  return db.prepare('UPDATE log_revisions SET status = ?, version = version + 1, updated_at = ? WHERE id = ? AND version = ?')
    .run(status, now(), id, version).changes > 0;
}

/** Removes a withdrawn revision at `version`; false when it changed meanwhile. */
export function deleteRevision(db: Db, id: string, version: number): boolean {
  assertDataWrite('deleteRevision()');
  return db.prepare('DELETE FROM log_revisions WHERE id = ? AND version = ?').run(id, version).changes > 0;
}

function toApiLog(db: Db, row: LogRow): ApiLog {
  const links = (db.prepare('SELECT url FROM log_links WHERE log_id = ? ORDER BY position').all(row.id) as { url: string }[])
    .map((link) => link.url).filter(Boolean);
  const images = (db.prepare('SELECT url, caption, credit FROM log_images WHERE log_id = ? ORDER BY position').all(row.id) as ApiLogImage[])
    .filter((image) => image.url);
  return {
    id: row.id, title: row.title, body: row.body, startDate: row.start_date, endDate: row.end_date,
    significance: row.significance, eventType: row.event_type, galaxy: row.galaxy.trim(), region: row.region.trim(),
    system: row.system.trim(), planet: row.planet.trim(), coordinates: row.coordinates.trim(), planetIndex: row.planet_index,
    reportingTraveller: row.reporting_traveller.trim(),
    mentionedTravellers: splitNames(row.mentioned_travellers), mentionedCivilizations: splitNames(row.mentioned_civilizations),
    links, images, publishedAt: row.published_at ?? '',
  };
}

const LOG_COLUMNS = `id, title, body, start_date, end_date, significance, event_type, galaxy, region, system, planet,
  coordinates, planet_index, reporting_traveller, mentioned_travellers, mentioned_civilizations, published_at`;

/** A published log, or null for an unknown or unpublished one. */
export function getPublishedLog(db: Db, id: string): ApiLog | null {
  const row = db.prepare(`SELECT ${LOG_COLUMNS} FROM logs WHERE id = ? AND status = 'published'`).get(id) as LogRow | undefined;
  return row ? toApiLog(db, row) : null;
}

/** The most recently published logs, newest first, with when each last changed: the Atom feed's entries (#15). */
export function listRecentlyPublishedLogs(db: Db, limit: number): (ApiLog & { updatedAt: string })[] {
  const rows = db.prepare(`SELECT ${LOG_COLUMNS}, updated_at FROM logs WHERE status = 'published'
    ORDER BY published_at DESC, id DESC LIMIT ?`).all(limit) as (LogRow & { updated_at: string })[];
  return rows.map((row) => ({ ...toApiLog(db, row), updatedAt: row.updated_at }));
}

/** One published log on the timeline (#16): enough to list it and link its page. */
export interface TimelineEntry { id: string; title: string; startDate: string; endDate: string; significance: string; eventType: string }

/** Every published log, newest start date first, the ID as the tie-breaker: the timeline's entries. */
export function listTimeline(db: Db, limit: number): TimelineEntry[] {
  return db.prepare(`SELECT id, title, start_date AS startDate, end_date AS endDate, significance, event_type AS eventType
    FROM logs WHERE status = 'published' ORDER BY start_date DESC, id DESC LIMIT ?`).all(limit) as TimelineEntry[];
}

/** A row of a statistics table (#18): a value and how many published logs have it. */
export interface StatRow { key: string; count: number }

/** Published logs counted by year, event type, significance, region and reporting traveller (#18). */
export function publishedLogStats(db: Db, top: number): {
  total: number; years: StatRow[]; eventTypes: StatRow[]; significances: StatRow[];
  regions: { rows: StatRow[]; distinct: number }; travellers: { rows: StatRow[]; distinct: number };
} {
  const rows = (sql: string, ...params: (string | number)[]) => db.prepare(sql).all(...params) as StatRow[];
  const total = (db.prepare("SELECT count(*) AS n FROM logs WHERE status = 'published'").get() as { n: number }).n;
  const years = rows(`SELECT substr(start_date, 1, 4) AS key, count(*) AS count FROM logs WHERE status = 'published'
    GROUP BY key ORDER BY key DESC`);
  const counted = (column: 'event_type' | 'significance') => rows(`SELECT ${column} AS key, count(*) AS count FROM logs
    WHERE status = 'published' GROUP BY key`);
  // Regions as the filter matches them, ignoring case: one spelling of each, the most frequent first.
  const regionSql = `FROM logs WHERE status = 'published' AND trim(region) <> '' GROUP BY lower(trim(region))`;
  const regions = rows(`SELECT min(trim(region)) AS key, count(*) AS count ${regionSql} ORDER BY count DESC, key COLLATE NOCASE LIMIT ?`, top);
  const regionCount = (db.prepare(`SELECT count(*) AS n FROM (SELECT 1 ${regionSql})`).get() as { n: number }).n;
  const travellerSql = `FROM log_names JOIN logs ON logs.id = log_names.log_id
    WHERE logs.status = 'published' AND log_names.kind = 'reporting_traveller' GROUP BY log_names.normalized_name`;
  const travellers = rows(`SELECT min(log_names.name) AS key, count(*) AS count ${travellerSql} ORDER BY count DESC, key COLLATE NOCASE LIMIT ?`, top);
  const travellerCount = (db.prepare(`SELECT count(*) AS n FROM (SELECT 1 ${travellerSql})`).get() as { n: number }).n;
  return {
    total, years, eventTypes: counted('event_type'), significances: counted('significance'),
    regions: { rows: regions, distinct: regionCount }, travellers: { rows: travellers, distinct: travellerCount },
  };
}

/**
 * Another log that looks like the same event (#19): the same title, or the same start date and system, both ignoring
 * case and surrounding spaces. Only logs the viewer may see are compared, so a notice never reveals another member's
 * draft or a log in review to a Traveller: published logs, the viewer's own, and for reviewers every log but drafts.
 */
export function similarLogs(db: Db, log: { id: string | null; title: string; startDate: string; system: string },
  viewer: { memberId: string | null; reviewer: boolean }): { sameTitle: { id: string; title: string } | null; sameDateAndSystem: { id: string; title: string } | null } {
  const visible = `(status = 'published' OR (author_id IS NOT NULL AND author_id = ?) OR (? = 1 AND status <> 'draft'))`;
  const params = [viewer.memberId, viewer.reviewer ? 1 : 0, log.id ?? ''];
  const first = (where: string, ...values: string[]) => (db.prepare(`SELECT id, title FROM logs WHERE ${visible} AND id <> ? AND ${where}
    ORDER BY CASE status WHEN 'published' THEN 0 ELSE 1 END, start_date DESC, id LIMIT 1`).get(...params, ...values) as { id: string; title: string } | undefined) ?? null;
  const title = log.title.trim();
  const system = log.system.trim();
  return {
    sameTitle: title ? first('lower(trim(title)) = lower(?)', title) : null,
    sameDateAndSystem: log.startDate && system ? first('start_date = ? AND lower(trim(system)) = lower(?)', log.startDate, system) : null,
  };
}

/** The position after a log in the feed: its start date and ID (API-8). */
export interface LogFeedPosition { startDate: string; id: string }

/**
 * The conditions of the feed's filters (#13), all combined: an FTS5 match over the title, text, places and names; event
 * type and significance; galaxy, region and system ignoring case; a traveller who reported or is mentioned, or a
 * civilization, by normalized name; and a range of start dates. Parameterized throughout (SRV-4).
 */
function filterConditions(filters: LogFilters, base: { where: string[]; params: (string | number)[] } = { where: ["status = 'published'"], params: [] }): { sql: string; params: (string | number)[] } {
  const where = [...base.where];
  const params: (string | number)[] = [...base.params];
  const match = ftsQuery(filters.q);
  if (filters.q.trim() && !match) where.push('0');
  if (match) { where.push('id IN (SELECT log_id FROM logs_fts WHERE logs_fts MATCH ?)'); params.push(match); }
  if (filters.eventType) { where.push('event_type = ?'); params.push(filters.eventType); }
  if (filters.significance) { where.push('significance = ?'); params.push(filters.significance); }
  for (const [column, value] of [['galaxy', filters.galaxy], ['region', filters.region], ['system', filters.system]] as const) {
    if (value) { where.push(`trim(${column}) = ? COLLATE NOCASE`); params.push(value.trim()); }
  }
  if (filters.traveller) {
    where.push("id IN (SELECT log_id FROM log_names WHERE kind IN ('reporting_traveller', 'mentioned_traveller') AND normalized_name = ?)");
    params.push(normalizeName(filters.traveller));
  }
  if (filters.civilization) {
    where.push("id IN (SELECT log_id FROM log_names WHERE kind = 'civilization' AND normalized_name = ?)");
    params.push(normalizeName(filters.civilization));
  }
  if (filters.from) { where.push('start_date >= ?'); params.push(filters.from); }
  if (filters.to) { where.push('start_date <= ?'); params.push(filters.to); }
  return { sql: where.join(' AND '), params };
}

/**
 * Published logs that match the filters, newest start date first, the ID as the unique tie-breaker, so pages never
 * shift while new logs are published (API-8). Returns one page, the position after it (null on the last page) and how
 * many logs match in all.
 */
export function listPublishedLogs(db: Db, options: { limit: number; after: LogFeedPosition | null; filters?: LogFilters }):
  { items: ApiLog[]; next: LogFeedPosition | null; total: number } {
  const { sql, params } = filterConditions(options.filters ?? emptyFilters());
  const total = (db.prepare(`SELECT count(*) AS n FROM logs WHERE ${sql}`).get(...params) as { n: number }).n;
  const rows = (options.after
    ? db.prepare(`SELECT ${LOG_COLUMNS} FROM logs WHERE ${sql} AND (start_date < ? OR (start_date = ? AND id < ?))
        ORDER BY start_date DESC, id DESC LIMIT ?`).all(...params, options.after.startDate, options.after.startDate, options.after.id, options.limit + 1)
    : db.prepare(`SELECT ${LOG_COLUMNS} FROM logs WHERE ${sql} ORDER BY start_date DESC, id DESC LIMIT ?`)
      .all(...params, options.limit + 1)) as LogRow[];
  const page = rows.slice(0, options.limit);
  const last = page[page.length - 1];
  return {
    items: page.map((row) => toApiLog(db, row)),
    next: rows.length > options.limit && last ? { startDate: last.start_date, id: last.id } : null,
    total,
  };
}

/**
 * The Manage page (#44): every log but other members' drafts, imported logs included, matching the feed's filters
 * (#13) and optionally one status; last changed first, the ID breaking ties (API-8), with how many match in all.
 */
export function listManagedLogs(db: Db, options: { viewerId: string; status: LogStatus | null; filters: LogFilters }, page: { limit: number; after: MemberLogPosition | null }):
  { items: MemberLogRecord[]; next: MemberLogPosition | null; total: number } {
  const base = { where: ["(status <> 'draft' OR author_id = ?)"], params: [options.viewerId] as (string | number)[] };
  if (options.status) { base.where.push('status = ?'); base.params.push(options.status); }
  const { sql, params } = filterConditions(options.filters, base);
  const total = (db.prepare(`SELECT count(*) AS n FROM logs WHERE ${sql}`).get(...params) as { n: number }).n;
  const where = [`logs.id IN (SELECT id FROM logs WHERE ${sql})`];
  const values = [...params];
  if (page.after) {
    where.push('(logs.updated_at < ? OR (logs.updated_at = ? AND logs.id < ?))');
    values.push(page.after.at, page.after.at, page.after.id);
  }
  const rows = db.prepare(`${FULL_LOG_SELECT} WHERE ${where.join(' AND ')} ORDER BY logs.updated_at DESC, logs.id DESC LIMIT ?`)
    .all(...values, page.limit + 1) as FullLogRow[];
  const items = rows.slice(0, page.limit).map((row) => toMemberLog(db, row));
  const last = items.at(-1);
  return { items, next: rows.length > page.limit && last ? { at: last.updatedAt, id: last.id } : null, total };
}

/** A traveller's or a civilization's service record (#14): what the published logs say about them. */
export interface NameRecord {
  /** The name as the logs spell it (the first spelling, when they differ only in case or spacing). */
  name: string;
  /** Published logs that name them. */
  logs: number;
  /** Of those, the logs they reported (travellers only; 0 for a civilization). */
  reported: number;
  /** Of those, the logs that mention them. */
  mentioned: number;
  firstDate: string;
  lastDate: string;
}

/** The record of a traveller (reported or mentioned) or a civilization, by normalized name; null when no published log names them. */
export function nameRecord(db: Db, kind: 'traveller' | 'civilization', name: string): NameRecord | null {
  const kinds = kind === 'traveller' ? ['reporting_traveller', 'mentioned_traveller'] : ['civilization'];
  const row = db.prepare(`SELECT min(log_names.name) AS name, count(DISTINCT logs.id) AS logs,
      count(DISTINCT CASE WHEN log_names.kind = 'reporting_traveller' THEN logs.id END) AS reported,
      count(DISTINCT CASE WHEN log_names.kind <> 'reporting_traveller' THEN logs.id END) AS mentioned,
      min(logs.start_date) AS firstDate, max(logs.start_date) AS lastDate
    FROM log_names JOIN logs ON logs.id = log_names.log_id
    WHERE logs.status = 'published' AND log_names.normalized_name = ? AND log_names.kind IN (${kinds.map(() => '?').join(', ')})`)
    .get(normalizeName(name), ...kinds) as NameRecord | undefined;
  return row && row.logs > 0 ? row : null;
}

export interface LogFacets { regions: string[]; systems: string[]; travellers: string[]; civilizations: string[] }

/** What the published logs name, for the search form's suggestions (#13): each list sorted, without duplicates. */
export function publishedLogFacets(db: Db): LogFacets {
  return logFacets(db, "logs.status = 'published'", []);
}

/** What the logs on a Manager's Manage page name (#44): every status, but only their own drafts, as the list shows. */
export function managedLogFacets(db: Db, viewerId: string): LogFacets {
  return logFacets(db, "(logs.status <> 'draft' OR logs.author_id = ?)", [viewerId]);
}

/** The suggestions of the logs that match `where` (a condition on `logs`, written here, never from input). */
function logFacets(db: Db, where: string, params: string[]): LogFacets {
  // Places as the filter matches them, ignoring case: one spelling of each.
  const column = (name: 'region' | 'system') => (db.prepare(`SELECT min(trim(${name})) AS value FROM logs
    WHERE ${where} AND trim(${name}) <> '' GROUP BY lower(trim(${name})) ORDER BY value COLLATE NOCASE LIMIT 1000`).all(...params) as { value: string }[]).map((row) => row.value);
  const names = (kinds: string[]) => (db.prepare(`SELECT min(log_names.name) AS value FROM log_names JOIN logs ON logs.id = log_names.log_id
    WHERE ${where} AND log_names.kind IN (${kinds.map(() => '?').join(', ')})
    GROUP BY log_names.normalized_name ORDER BY value COLLATE NOCASE LIMIT 1000`).all(...params, ...kinds) as { value: string }[]).map((row) => row.value);
  return {
    regions: column('region'),
    systems: column('system'),
    travellers: names(['reporting_traveller', 'mentioned_traveller']),
    civilizations: names(['civilization']),
  };
}

/** The import keys (#11) already stored, of the given ones. */
export function existingImportKeys(db: Db, keys: readonly string[]): Set<string> {
  const found = new Set<string>();
  const select = db.prepare('SELECT 1 FROM logs WHERE import_key = ?');
  for (const key of keys) if (select.get(key) !== undefined) found.add(key);
  return found;
}

/** The next free sort key: new logs go after every log already in the CSV order. */
export function nextSortKey(db: Db): number {
  return (db.prepare('SELECT coalesce(max(sort_key), 0) + 1 AS n FROM logs').get() as { n: number }).n;
}

/** Rows per content table, for the restore report. */
export function contentCounts(db: Db): Record<string, number> {
  const count = (table: 'logs' | 'members') => (db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n;
  return { logs: count('logs'), members: count('members') };
}

interface CsvLogRow extends Omit<LogRow, 'published_at'> { sort_key: number | null }

/**
 * Every published log as the published CSV needs it (#8, docs/PLAN.md §5): stored values, verbatim; five link and three
 * image slots by position. In CSV order: by `sort_key` (the sheet's submission order), then logs without one by
 * publication, the ID as the tie-breaker.
 */
export function listCsvLogs(db: Db): CsvLog[] {
  const rows = db.prepare(`SELECT id, title, body, start_date, end_date, significance, event_type, galaxy, region, system,
    planet, coordinates, reporting_traveller, mentioned_travellers, mentioned_civilizations, sort_key
    FROM logs WHERE status = 'published' ORDER BY sort_key IS NULL, sort_key, published_at, id`).all() as CsvLogRow[];
  const linksOf = db.prepare('SELECT position, url FROM log_links WHERE log_id = ?');
  const imagesOf = db.prepare('SELECT position, url, caption, credit FROM log_images WHERE log_id = ?');
  return rows.map((row) => {
    const links = ['', '', '', '', ''];
    for (const link of linksOf.all(row.id) as { position: number; url: string }[]) links[link.position - 1] = link.url;
    const images = [1, 2, 3].map(() => ({ url: '', caption: '', credit: '' }));
    for (const image of imagesOf.all(row.id) as (ApiLogImage & { position: number })[]) {
      images[image.position - 1] = { url: image.url, caption: image.caption, credit: image.credit };
    }
    return {
      startDate: row.start_date, endDate: row.end_date, significance: row.significance, region: row.region,
      system: row.system, planet: row.planet, body: row.body, mentionedTravellers: row.mentioned_travellers,
      title: row.title, galaxy: row.galaxy, eventType: row.event_type, reportingTraveller: row.reporting_traveller,
      coordinates: row.coordinates, mentionedCivilizations: row.mentioned_civilizations, links, images,
    };
  });
}

// ---------------------------------------------------------------- members (#6, spec §9.4, §9.5)
// Writing a member is a data write (BAK-8); session rows are not, so the session functions do not call
// assertDataWrite(). Callers validate and normalize input first.

interface MemberRow {
  id: string;
  auth_source: AuthSource;
  username: string | null;
  display_name: string;
  password_hash: string | null;
  role: MemberRole;
  is_active: number;
  iam_traveller_id: string | null;
  iam_traveller_name: string | null;
  iam_permission: string | null;
  created_at: string;
  updated_at: string;
}

function toMember(row: MemberRow): AdminMember {
  return {
    id: row.id,
    // MEM-6: an AGT member's username is their Traveller Name.
    username: row.auth_source === 'agt_iam' ? row.iam_traveller_name ?? row.display_name : row.username ?? '',
    displayName: row.display_name,
    role: row.role,
    authSource: row.auth_source,
    isActive: row.is_active === 1,
    agtTravellerId: row.iam_traveller_id,
    iamPermission: row.iam_permission,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** What `GET /api/member/session` returns (MEM-6). */
export function toMemberSession(member: AdminMember): MemberSession {
  const { id, username, displayName, role, authSource } = member;
  return { id, username, displayName, role, authSource };
}

export function getMember(db: Db, id: string): AdminMember | null {
  const row = db.prepare('SELECT * FROM members WHERE id = ?').get(id) as MemberRow | undefined;
  return row ? toMember(row) : null;
}

export function memberUsernameTaken(db: Db, username: string): boolean {
  return db.prepare('SELECT 1 FROM members WHERE username = ?').get(username) !== undefined;
}

/** A local member's account and password hash, by username (stored lowercase) or ID, active or not. */
export function localMemberCredentials(db: Db, by: { username: string } | { id: string }): { member: AdminMember; passwordHash: string } | null {
  const row = ('username' in by
    ? db.prepare("SELECT * FROM members WHERE username = ? AND auth_source = 'local'").get(by.username)
    : db.prepare("SELECT * FROM members WHERE id = ? AND auth_source = 'local'").get(by.id)) as MemberRow | undefined;
  return row ? { member: toMember(row), passwordHash: row.password_hash! } : null;
}

export interface MemberPagePosition { createdAt: string; id: string }

/** One page of members, newest first, the ID breaking ties (API-8). `search` matches usernames and Traveller names. */
export function listMembers(db: Db, options: { limit: number; after: MemberPagePosition | null; search: string }):
  { members: AdminMember[]; more: boolean } {
  const conditions: string[] = [];
  const values: (string | number)[] = [];
  if (options.after) {
    conditions.push('(created_at < ? OR (created_at = ? AND id < ?))');
    values.push(options.after.createdAt, options.after.createdAt, options.after.id);
  }
  if (options.search) {
    const pattern = `%${options.search.replace(/[\\%_]/g, (match) => `\\${match}`)}%`;
    conditions.push("(username LIKE ? ESCAPE '\\' OR display_name LIKE ? ESCAPE '\\' OR iam_traveller_name LIKE ? ESCAPE '\\')");
    values.push(pattern, pattern, pattern);
  }
  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const rows = db.prepare(`SELECT * FROM members ${where} ORDER BY created_at DESC, id DESC LIMIT ?`).all(...values, options.limit + 1) as MemberRow[];
  return { members: rows.slice(0, options.limit).map(toMember), more: rows.length > options.limit };
}

export function insertLocalMember(db: Db, input: { id: string; username: string; displayName: string; role: MemberRole; passwordHash: string }): AdminMember {
  assertDataWrite('insertLocalMember()');
  const at = now();
  db.prepare(`INSERT INTO members (id, auth_source, username, display_name, password_hash, role, is_active, created_at, updated_at)
    VALUES (?, 'local', ?, ?, ?, ?, 1, ?, ?)`).run(input.id, input.username, input.displayName, input.passwordHash, input.role, at, at);
  return getMember(db, input.id)!;
}

/** The Admin-editable fields of a member (MEM-7). */
export function updateMember(db: Db, id: string, input: { displayName: string; role: MemberRole; isActive: boolean }): AdminMember {
  assertDataWrite('updateMember()');
  db.prepare('UPDATE members SET display_name = ?, role = ?, is_active = ?, updated_at = ? WHERE id = ?')
    .run(input.displayName, input.role, input.isActive ? 1 : 0, now(), id);
  return getMember(db, id)!;
}

export function updateMemberPassword(db: Db, id: string, passwordHash: string): void {
  assertDataWrite('updateMemberPassword()');
  db.prepare('UPDATE members SET password_hash = ?, updated_at = ? WHERE id = ?').run(passwordHash, now(), id);
}

/** Deletes a member; their sessions go with them (`ON DELETE CASCADE`). Logs keep their Reporting Traveller text. */
export function deleteMember(db: Db, id: string): void {
  assertDataWrite('deleteMember()');
  db.prepare('DELETE FROM members WHERE id = ?').run(id);
}

/** An AGT member by traveller ID, active or not (IAM-7). */
export function iamMember(db: Db, travellerId: string): AdminMember | null {
  const row = db.prepare("SELECT * FROM members WHERE iam_traveller_id = ? AND auth_source = 'agt_iam'").get(travellerId) as MemberRow | undefined;
  return row ? toMember(row) : null;
}

export interface IamMemberInput { travellerId: string; travellerName: string; permission: string; role: MemberRole }

/** Creates an AGT member at their first sign-in, or refreshes their name, tier and role (IAM-7). */
export function upsertIamMember(db: Db, id: string, input: IamMemberInput, existing: boolean): AdminMember {
  assertDataWrite('upsertIamMember()');
  const at = now();
  if (existing) {
    db.prepare(`UPDATE members SET display_name = ?, role = ?, iam_traveller_name = ?, iam_permission = ?, iam_synced_at = ?, updated_at = ?
      WHERE id = ?`).run(input.travellerName, input.role, input.travellerName, input.permission, at, at, id);
  } else {
    db.prepare(`INSERT INTO members (id, auth_source, username, display_name, password_hash, role, is_active, iam_traveller_id,
      iam_traveller_name, iam_permission, iam_synced_at, created_at, updated_at) VALUES (?, 'agt_iam', NULL, ?, NULL, ?, 1, ?, ?, ?, ?, ?, ?)`)
      .run(id, input.travellerName, input.role, input.travellerId, input.travellerName, input.permission, at, at, at);
  }
  return getMember(db, id)!;
}

/** Stores a member session (MEM-4) and purges the expired ones. */
export function insertMemberSession(db: Db, tokenHash: string, memberId: string, expiresAt: Date): void {
  const at = now();
  db.prepare('DELETE FROM member_sessions WHERE expires_at <= ?').run(at);
  db.prepare('INSERT INTO member_sessions (token_hash, member_id, expires_at, created_at) VALUES (?, ?, ?, ?)')
    .run(tokenHash, memberId, expiresAt.toISOString(), at);
}

/** The active member of an unexpired session, or null (MEM-4). */
export function memberForSession(db: Db, tokenHash: string): AdminMember | null {
  const row = db.prepare(`SELECT members.* FROM member_sessions JOIN members ON members.id = member_sessions.member_id
    WHERE member_sessions.token_hash = ? AND member_sessions.expires_at > ? AND members.is_active = 1`).get(tokenHash, now()) as MemberRow | undefined;
  return row ? toMember(row) : null;
}

export function deleteMemberSession(db: Db, tokenHash: string): void {
  db.prepare('DELETE FROM member_sessions WHERE token_hash = ?').run(tokenHash);
}

/** AUTH-4: ends every session of a member, or every one but `except`. */
export function deleteMemberSessions(db: Db, memberId: string, except?: string): void {
  if (except) db.prepare('DELETE FROM member_sessions WHERE member_id = ? AND token_hash <> ?').run(memberId, except);
  else db.prepare('DELETE FROM member_sessions WHERE member_id = ?').run(memberId);
}

/** IAM-8: turning AGT sign-in off ends every AGT member's sessions. */
export function deleteIamMemberSessions(db: Db): void {
  db.prepare("DELETE FROM member_sessions WHERE member_id IN (SELECT id FROM members WHERE auth_source = 'agt_iam')").run();
}

// ------------------------------------------------------------- uploads (#10)

/** An uploaded image as stored (DATA-9): the file is `uploads/<id>.<extension>`. */
export interface UploadRecord {
  id: string;
  ownerId: string | null;
  mimeType: UploadMimeType;
  extension: UploadExtension;
  size: number;
  sha256: string;
  width: number;
  height: number;
  createdAt: string;
}

interface UploadRow {
  id: string; owner_id: string | null; mime_type: UploadMimeType; extension: UploadExtension; size: number; sha256: string;
  width: number; height: number; created_at: string;
}

const toUpload = (row: UploadRow): UploadRecord => ({
  id: row.id, ownerId: row.owner_id, mimeType: row.mime_type, extension: row.extension, size: row.size, sha256: row.sha256,
  width: row.width, height: row.height, createdAt: row.created_at,
});

export function insertUpload(db: Db, upload: Omit<UploadRecord, 'createdAt'>): UploadRecord {
  assertDataWrite('insertUpload()');
  const now = new Date().toISOString();
  db.prepare(`INSERT INTO uploads (id, owner_id, mime_type, extension, size, sha256, width, height, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(upload.id, upload.ownerId, upload.mimeType, upload.extension, upload.size, upload.sha256, upload.width, upload.height, now, now);
  return { ...upload, createdAt: now };
}

export function getUpload(db: Db, id: string): UploadRecord | null {
  const row = db.prepare('SELECT * FROM uploads WHERE id = ?').get(id) as UploadRow | undefined;
  return row ? toUpload(row) : null;
}

/** Every stored upload, for the restore's checks. */
export function listUploads(db: Db): UploadRecord[] {
  return (db.prepare('SELECT * FROM uploads ORDER BY id').all() as UploadRow[]).map(toUpload);
}

/** The logs whose images show an upload: the published images, and the open revisions that carry it. */
export function uploadUses(db: Db, id: string): { logs: { id: string; status: string; authorId: string | null }[]; revisions: { logId: string; authorId: string | null }[] } {
  const logs = db.prepare(`SELECT DISTINCT logs.id, logs.status, logs.author_id AS authorId FROM log_images
    JOIN logs ON logs.id = log_images.log_id WHERE log_images.upload_id = ?`).all(id) as { id: string; status: string; authorId: string | null }[];
  const revisions = (db.prepare(`SELECT log_revisions.log_id AS logId, logs.author_id AS authorId, log_revisions.content FROM log_revisions
    JOIN logs ON logs.id = log_revisions.log_id
    WHERE log_revisions.status IN ('submitted', 'changes_requested') AND instr(log_revisions.content, ?) > 0`)
    .all(`/uploads/${id}.`) as { logId: string; authorId: string | null; content: string }[])
    .filter((row) => revisionUploadIds(row.content).has(id))
    .map(({ logId, authorId }) => ({ logId, authorId }));
  return { logs, revisions };
}

/** The uploads a log shows or its open revision carries: these may stay on it whoever edits it. */
export function logUploadIds(db: Db, logId: string): Set<string> {
  const ids = new Set((db.prepare('SELECT upload_id FROM log_images WHERE log_id = ? AND upload_id IS NOT NULL').all(logId) as { upload_id: string }[])
    .map((row) => row.upload_id));
  const open = db.prepare("SELECT content FROM log_revisions WHERE log_id = ? AND status IN ('submitted', 'changes_requested')").get(logId) as { content: string } | undefined;
  if (open) for (const id of revisionUploadIds(open.content)) ids.add(id);
  return ids;
}

function revisionUploadIds(content: string): Set<string> {
  const ids = new Set<string>();
  try {
    const images = (JSON.parse(content) as { images?: { url?: unknown }[] }).images ?? [];
    for (const image of images) {
      const upload = typeof image.url === 'string' ? parseUploadUrl(image.url) : null;
      if (upload) ids.add(upload.id);
    }
  } catch {
    // Content is always written as JSON by the app; anything else carries no uploads.
  }
  return ids;
}

/** Uploads created before `before` that no log image and no open revision uses: the clean-up deletes them. */
export function unusedUploads(db: Db, before: string): UploadRecord[] {
  const inRevisions = new Set<string>();
  for (const { content } of db.prepare("SELECT content FROM log_revisions WHERE status IN ('submitted', 'changes_requested')").all() as { content: string }[]) {
    for (const id of revisionUploadIds(content)) inRevisions.add(id);
  }
  return (db.prepare(`SELECT * FROM uploads WHERE created_at < ?
    AND NOT EXISTS (SELECT 1 FROM log_images WHERE log_images.upload_id = uploads.id) ORDER BY created_at, id`).all(before) as UploadRow[])
    .map(toUpload)
    .filter((upload) => !inRevisions.has(upload.id));
}

export function deleteUploads(db: Db, ids: string[]): void {
  assertDataWrite('deleteUploads()');
  const remove = db.prepare('DELETE FROM uploads WHERE id = ?');
  for (const id of ids) remove.run(id);
}
