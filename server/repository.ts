/** All SQL of the main database (SRV-4), parameterized. Every function that writes calls `assertDataWrite()` (BAK-8). */
import { randomUUID } from 'node:crypto';
import type { ApiLog, ApiLogImage } from '../src/lib/api';
import { normalizeName, splitNames } from '../src/lib/logFields';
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

export type LogStatus = 'draft' | 'submitted' | 'changes_requested' | 'published' | 'rejected' | 'unpublished';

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
  /** A private review note; never public. */
  adminNote?: string;
}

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
  reporting_traveller: string;
  mentioned_travellers: string;
  mentioned_civilizations: string;
  published_at: string | null;
}

/** Writes the derived rows of a log: its names (for the traveller and civilization pages) and its search entry. */
function writeLogIndexes(db: Db, id: string, log: StoredLog): void {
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
      sort_key, submitted_at, published_at, import_key, admin_note, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      id, log.status, log.title, log.body, log.startDate, log.endDate, log.significance, log.eventType, log.galaxy,
      log.region, log.system, log.planet, log.coordinates, log.planetIndex, log.reportingTraveller,
      log.mentionedTravellers, log.mentionedCivilizations, log.sortKey, log.submittedAt, log.publishedAt, log.importKey ?? null, log.adminNote ?? '',
      timestamp, timestamp,
    );
    const insertLink = db.prepare('INSERT INTO log_links (log_id, position, url) VALUES (?, ?, ?)');
    log.links.forEach((url, index) => insertLink.run(id, index + 1, url));
    const insertImage = db.prepare('INSERT INTO log_images (log_id, position, url, caption, credit) VALUES (?, ?, ?, ?, ?)');
    log.images.forEach((image, index) => insertImage.run(id, index + 1, image.url, image.caption, image.credit));
    writeLogIndexes(db, id, log);
  })();
  return id;
}

function toApiLog(db: Db, row: LogRow): ApiLog {
  const links = (db.prepare('SELECT url FROM log_links WHERE log_id = ? ORDER BY position').all(row.id) as { url: string }[])
    .map((link) => link.url).filter(Boolean);
  const images = (db.prepare('SELECT url, caption, credit FROM log_images WHERE log_id = ? ORDER BY position').all(row.id) as ApiLogImage[])
    .filter((image) => image.url);
  return {
    id: row.id, title: row.title, body: row.body, startDate: row.start_date, endDate: row.end_date,
    significance: row.significance, eventType: row.event_type, galaxy: row.galaxy.trim(), region: row.region.trim(),
    system: row.system.trim(), planet: row.planet.trim(), coordinates: row.coordinates.trim(),
    reportingTraveller: row.reporting_traveller.trim(),
    mentionedTravellers: splitNames(row.mentioned_travellers), mentionedCivilizations: splitNames(row.mentioned_civilizations),
    links, images, publishedAt: row.published_at ?? '',
  };
}

const LOG_COLUMNS = `id, title, body, start_date, end_date, significance, event_type, galaxy, region, system, planet,
  coordinates, reporting_traveller, mentioned_travellers, mentioned_civilizations, published_at`;

/** A published log, or null for an unknown or unpublished one. */
export function getPublishedLog(db: Db, id: string): ApiLog | null {
  const row = db.prepare(`SELECT ${LOG_COLUMNS} FROM logs WHERE id = ? AND status = 'published'`).get(id) as LogRow | undefined;
  return row ? toApiLog(db, row) : null;
}

/** The position after a log in the feed: its start date and ID (API-8). */
export interface LogFeedPosition { startDate: string; id: string }

/**
 * Published logs, newest start date first, the ID as the unique tie-breaker, so pages never shift while new logs are
 * published (API-8). Returns one page and the position after it, or null on the last page.
 */
export function listPublishedLogs(db: Db, options: { limit: number; after: LogFeedPosition | null }):
  { items: ApiLog[]; next: LogFeedPosition | null } {
  const rows = (options.after
    ? db.prepare(`SELECT ${LOG_COLUMNS} FROM logs WHERE status = 'published' AND (start_date < ? OR (start_date = ? AND id < ?))
        ORDER BY start_date DESC, id DESC LIMIT ?`).all(options.after.startDate, options.after.startDate, options.after.id, options.limit + 1)
    : db.prepare(`SELECT ${LOG_COLUMNS} FROM logs WHERE status = 'published' ORDER BY start_date DESC, id DESC LIMIT ?`)
      .all(options.limit + 1)) as LogRow[];
  const page = rows.slice(0, options.limit);
  const last = page[page.length - 1];
  return {
    items: page.map((row) => toApiLog(db, row)),
    next: rows.length > options.limit && last ? { startDate: last.start_date, id: last.id } : null,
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
  return { logs: (db.prepare('SELECT count(*) AS n FROM logs').get() as { n: number }).n };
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
