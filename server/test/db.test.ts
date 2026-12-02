import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import Database from 'better-sqlite3';
import { EXPECTED_TABLES, MIGRATIONS, SCHEMA_VERSION, missingTables, openDatabase, runMigrations, schemaVersion } from '../db';

const dir = mkdtempSync(path.join(tmpdir(), 'htf-db-test-'));
after(() => rmSync(dir, { recursive: true, force: true }));

describe('database migrations', () => {
  it('numbers migrations consecutively from 1', () => {
    assert.deepEqual(MIGRATIONS.map((migration) => migration.version), MIGRATIONS.map((_, index) => index + 1));
    assert.equal(SCHEMA_VERSION, MIGRATIONS.length);
  });

  it('creates the full schema on an empty database', () => {
    const db = openDatabase(path.join(dir, 'empty.sqlite'));
    try {
      assert.equal(schemaVersion(db), SCHEMA_VERSION);
      assert.deepEqual(missingTables(db), []);
      assert.ok(EXPECTED_TABLES.length > 0);
    } finally {
      db.close();
    }
  });

  it('moves the sheet import\'s admin notes into the logs\' history (0005, #9)', () => {
    const db = new Database(path.join(dir, 'notes.sqlite'));
    try {
      for (const migration of MIGRATIONS.filter((candidate) => candidate.version <= 4)) db.exec(migration.sql);
      db.pragma('user_version = 4');
      const insert = db.prepare(`INSERT INTO logs (id, status, title, body, start_date, significance, event_type, galaxy,
        reporting_traveller, import_key, admin_note, created_at, updated_at)
        VALUES (?, 'rejected', 'T', 'B', '2026-06-05', 'Low', 'Lore', 'Hyades', 'X', ?, ?, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`);
      insert.run('3f2b8c1e-9d4a-4f6b-8a2c-1e5d7f9b0a3c', 'k1', 'Test record with every field filled');
      insert.run('4f2b8c1e-9d4a-4f6b-8a2c-1e5d7f9b0a3c', null, '');
      runMigrations(db);
      const events = db.prepare('SELECT id, log_id, actor_type, actor_name, action, note FROM log_events').all() as Record<string, string>[];
      assert.equal(events.length, 1, 'only imported logs get an event');
      assert.deepEqual({ ...events[0], id: undefined }, {
        id: undefined, log_id: '3f2b8c1e-9d4a-4f6b-8a2c-1e5d7f9b0a3c', actor_type: 'import', actor_name: 'Sheet import', action: 'imported',
        note: 'Test record with every field filled',
      });
      assert.match(events[0].id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/, 'a UUIDv4 (DATA-6)');
      const columns = (db.prepare('PRAGMA table_info(logs)').all() as { name: string }[]).map((column) => column.name);
      assert.equal(columns.includes('admin_note'), false);
      assert.equal(columns.includes('author_id'), true);
    } finally {
      db.close();
    }
  });

  it('upgrades a database from every released schema version, keeping its data', () => {
    for (let from = 1; from < SCHEMA_VERSION; from += 1) {
      const file = path.join(dir, `from-${from}.sqlite`);
      const db = new Database(file);
      try {
        for (const migration of MIGRATIONS.filter((candidate) => candidate.version <= from)) db.exec(migration.sql);
        db.pragma(`user_version = ${from}`);
        db.prepare(`INSERT INTO settings (key, value, created_at, updated_at)
          VALUES ('site.title', '"Kept"', '2024-02-02T00:00:00.000Z', '2024-02-02T00:00:00.000Z')`).run();
        assert.equal(runMigrations(db), SCHEMA_VERSION);
        assert.deepEqual(missingTables(db), []);
        assert.deepEqual(db.prepare('SELECT value FROM settings').get(), { value: '"Kept"' });
      } finally {
        db.close();
      }
    }
  });

  it('uses STRICT tables with record timestamps (DATA-8)', () => {
    const db = openDatabase(path.join(dir, 'strict.sqlite'));
    try {
      // Child rows of a log and the derived search index carry no timestamps of their own (DATA-8).
      const children = ['log_links', 'log_images', 'log_names', 'logs_fts'];
      for (const table of EXPECTED_TABLES.filter((name) => !children.includes(name))) {
        const sql = (db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?").get(table) as { sql: string }).sql;
        assert.match(sql, /\) STRICT$/, `${table} is STRICT`);
        const columns = (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((column) => column.name);
        assert.ok(columns.includes('created_at'), `${table} has created_at`);
        // Session rows are created and deleted, never updated.
        // Session rows and a log's history (append-only) are never updated.
        if (!['sessions', 'member_sessions', 'log_events'].includes(table)) assert.ok(columns.includes('updated_at'), `${table} has updated_at`);
      }
    } finally {
      db.close();
    }
  });

  it('refuses a database newer than the application supports', () => {
    const db = new Database(path.join(dir, 'newer.sqlite'));
    try {
      db.pragma(`user_version = ${SCHEMA_VERSION + 1}`);
      assert.throws(() => runMigrations(db), /newer than this application supports/);
    } finally {
      db.close();
    }
  });
});
