import { mkdirSync } from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import type { Database as SqliteDatabase } from 'better-sqlite3';
import initialSchema from './migrations/0001_initial.sql';
import logs from './migrations/0002_logs.sql';
import sheetImport from './migrations/0003_sheet_import.sql';
import members from './migrations/0004_members.sql';
import writingReview from './migrations/0005_writing_review.sql';
import revisions from './migrations/0006_revisions.sql';
import uploads from './migrations/0007_uploads.sql';
import managerRole from './migrations/0008_manager_role.sql';
import discordAnnouncements from './migrations/0009_discord_announcements.sql';

export type Db = SqliteDatabase;

/**
 * `foreignKeysOff`: the migration rebuilds a table other tables reference, which SQLite only allows with foreign keys
 * off (its documented "make other kinds of table schema changes" procedure). The runner turns them off around the
 * migration's transaction, refuses to commit if `PRAGMA foreign_key_check` finds a broken reference, and turns them
 * back on.
 */
export interface Migration { version: number; name: string; sql: string; foreignKeysOff?: boolean }

/** Numbered plain-SQL migrations. Never edit a released migration; add a new one. */
export const MIGRATIONS: Migration[] = [
  { version: 1, name: '0001_initial', sql: initialSchema },
  { version: 2, name: '0002_logs', sql: logs },
  { version: 3, name: '0003_sheet_import', sql: sheetImport },
  { version: 4, name: '0004_members', sql: members },
  { version: 5, name: '0005_writing_review', sql: writingReview },
  { version: 6, name: '0006_revisions', sql: revisions },
  { version: 7, name: '0007_uploads', sql: uploads },
  { version: 8, name: '0008_manager_role', sql: managerRole, foreignKeysOff: true },
  { version: 9, name: '0009_discord_announcements', sql: discordAnnouncements },
];

export const SCHEMA_VERSION = MIGRATIONS[MIGRATIONS.length - 1].version;

export const EXPECTED_TABLES = [
  'settings', 'admin', 'sessions', 'app_secrets', 'logs', 'log_links', 'log_images', 'log_names', 'logs_fts',
  'members', 'member_sessions', 'log_events', 'log_revisions', 'uploads', 'log_announcements',
];

export function schemaVersion(db: Db): number {
  return db.pragma('user_version', { simple: true }) as number;
}

/** Called for every migration applied, so the server log can record it. */
export type OnMigration = (migration: Migration) => void;

/**
 * Runs pending migrations of `migrations` (default: the main database's), each
 * in its own transaction, and records the version in `PRAGMA user_version`.
 */
export function runMigrations(db: Db, onApplied?: OnMigration, migrations: Migration[] = MIGRATIONS, label = 'Database'): number {
  const current = schemaVersion(db);
  const latest = migrations[migrations.length - 1].version;
  if (current > latest) {
    throw new Error(`${label} schema version ${current} is newer than this application supports (${latest}).`);
  }
  for (const migration of migrations) {
    if (migration.version <= current) continue;
    const foreignKeys = db.pragma('foreign_keys', { simple: true }) as number;
    // The pragma is a no-op inside a transaction, so it is set before the migration's own one begins.
    if (migration.foreignKeysOff) db.pragma('foreign_keys = OFF');
    try {
      db.transaction(() => {
        db.exec(migration.sql);
        if (migration.foreignKeysOff) {
          const broken = db.pragma('foreign_key_check') as unknown[];
          if (broken.length > 0) {
            throw new Error(`${label} migration ${migration.name} left ${broken.length} broken foreign key reference(s).`);
          }
        }
        db.pragma(`user_version = ${migration.version}`);
      })();
    } finally {
      if (migration.foreignKeysOff) db.pragma(`foreign_keys = ${foreignKeys ? 'ON' : 'OFF'}`);
    }
    onApplied?.(migration);
  }
  return schemaVersion(db);
}

/** Opens a SQLite file with the standard pragmas (DATA-5). */
export function openSqlite(file: string, options: { readonly?: boolean } = {}): Db {
  if (!options.readonly) mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file, { readonly: options.readonly ?? false, fileMustExist: options.readonly ?? false });
  db.pragma('busy_timeout = 5000');
  db.pragma('foreign_keys = ON');
  if (!options.readonly) db.pragma('journal_mode = WAL');
  return db;
}

export function openDatabase(file: string, options: { readonly?: boolean; onMigration?: OnMigration } = {}): Db {
  const db = openSqlite(file, options);
  if (!options.readonly) {
    try {
      runMigrations(db, options.onMigration);
    } catch (error) {
      db.close();
      throw error;
    }
  }
  return db;
}

export function missingTables(db: Db): string[] {
  const present = new Set(
    (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[])
      .map((row) => row.name),
  );
  return EXPECTED_TABLES.filter((table) => !present.has(table));
}
