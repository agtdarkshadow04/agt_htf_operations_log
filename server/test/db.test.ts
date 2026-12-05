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

  it('backfills first_published_at for every log published before (0009, #36)', () => {
    const db = new Database(path.join(dir, 'discord.sqlite'));
    try {
      db.pragma('foreign_keys = ON');
      runMigrations(db, undefined, MIGRATIONS.filter((candidate) => candidate.version <= 8));
      const at = '2026-01-01T00:00:00.000Z';
      const insert = db.prepare(`INSERT INTO logs (id, status, title, body, start_date, significance, event_type, galaxy, reporting_traveller,
        published_at, created_at, updated_at) VALUES (?, ?, 'T', 'B', '2026-06-05', 'Low', 'Lore', 'Hyades', 'R', ?, ?, ?)`);
      const ids = ['1a2b8c1e-9d4a-4f6b-8a2c-1e5d7f9b0a3c', '2a2b8c1e-9d4a-4f6b-8a2c-1e5d7f9b0a3c', '3a2b8c1e-9d4a-4f6b-8a2c-1e5d7f9b0a3c', '4a2b8c1e-9d4a-4f6b-8a2c-1e5d7f9b0a3c'];
      insert.run(ids[0], 'published', '2026-02-01T00:00:00.000Z', at, at);
      insert.run(ids[1], 'unpublished', '2026-03-01T00:00:00.000Z', at, at);
      insert.run(ids[2], 'submitted', null, at, at);
      insert.run(ids[3], 'unpublished', null, at, '2026-05-01T00:00:00.000Z');
      // Published first on 1 April, then unpublished: the first published event wins over published_at.
      db.prepare(`INSERT INTO log_events (id, log_id, actor_type, actor_id, actor_name, action, created_at)
        VALUES ('5a2b8c1e-9d4a-4f6b-8a2c-1e5d7f9b0a3c', ?, 'admin', NULL, 'admin', 'published', '2026-04-01T00:00:00.000Z')`).run(ids[3]);
      assert.equal(runMigrations(db), SCHEMA_VERSION);
      const first = (id: string) => (db.prepare('SELECT first_published_at FROM logs WHERE id = ?').get(id) as { first_published_at: string | null }).first_published_at;
      assert.deepEqual(ids.map(first), ['2026-02-01T00:00:00.000Z', '2026-03-01T00:00:00.000Z', null, '2026-04-01T00:00:00.000Z']);
      assert.deepEqual(db.prepare('SELECT count(*) AS n FROM log_announcements').get(), { n: 0 });
    } finally {
      db.close();
    }
  });

  it('rebuilds members for the Manager role without losing a row or a reference to it (0008, #44)', () => {
    const db = new Database(path.join(dir, 'manager.sqlite'));
    try {
      db.pragma('foreign_keys = ON');
      runMigrations(db, undefined, MIGRATIONS.filter((candidate) => candidate.version <= 7));
      const at = '2026-01-01T00:00:00.000Z';
      const member = '5a2b8c1e-9d4a-4f6b-8a2c-1e5d7f9b0a3c';
      const log = '6a2b8c1e-9d4a-4f6b-8a2c-1e5d7f9b0a3c';
      db.prepare(`INSERT INTO members (id, auth_source, username, display_name, password_hash, role, is_active, created_at, updated_at)
        VALUES (?, 'local', 'fulgre', 'Fulgre', 'hash', 'Archivist', 1, ?, ?)`).run(member, at, at);
      db.prepare('INSERT INTO member_sessions (token_hash, member_id, expires_at, created_at) VALUES (?, ?, ?, ?)').run('t'.repeat(64), member, at, at);
      db.prepare(`INSERT INTO logs (id, status, title, body, start_date, significance, event_type, galaxy, reporting_traveller,
        author_id, created_at, updated_at) VALUES (?, 'published', 'T', 'B', '2026-06-05', 'Low', 'Lore', 'Hyades', 'Fulgre', ?, ?, ?)`).run(log, member, at, at);
      db.prepare(`INSERT INTO log_events (id, log_id, actor_type, actor_id, actor_name, action, created_at)
        VALUES ('7a2b8c1e-9d4a-4f6b-8a2c-1e5d7f9b0a3c', ?, 'member', ?, 'Fulgre', 'published', ?)`).run(log, member, at);
      db.prepare(`INSERT INTO log_revisions (id, log_id, author_type, author_id, author_name, content, base_version, status, submitted_at, created_at, updated_at)
        VALUES ('8a2b8c1e-9d4a-4f6b-8a2c-1e5d7f9b0a3c', ?, 'member', ?, 'Fulgre', '{}', 1, 'submitted', ?, ?, ?)`).run(log, member, at, at, at);
      db.prepare(`INSERT INTO uploads (id, owner_id, mime_type, extension, size, sha256, width, height, created_at, updated_at)
        VALUES ('9a2b8c1e-9d4a-4f6b-8a2c-1e5d7f9b0a3c', ?, 'image/png', 'png', 1, ?, 1, 1, ?, ?)`).run(member, 'a'.repeat(64), at, at);

      assert.equal(runMigrations(db), SCHEMA_VERSION);
      assert.equal(db.pragma('foreign_keys', { simple: true }), 1, 'foreign keys are back on');
      // Nothing cascaded or was set to NULL when the old table went.
      const one = (sql: string) => db.prepare(sql).get();
      assert.deepEqual(one('SELECT username, role FROM members'), { username: 'fulgre', role: 'Archivist' });
      assert.deepEqual(one('SELECT member_id FROM member_sessions'), { member_id: member });
      assert.deepEqual(one('SELECT author_id FROM logs'), { author_id: member });
      assert.deepEqual(one('SELECT actor_id FROM log_events'), { actor_id: member });
      assert.deepEqual(one('SELECT author_id FROM log_revisions'), { author_id: member });
      assert.deepEqual(one('SELECT owner_id FROM uploads'), { owner_id: member });
      assert.deepEqual(db.pragma('foreign_key_check'), []);
      // The new role is accepted, an unknown one still refused, and the references still act.
      db.prepare("UPDATE members SET role = 'Manager'").run();
      assert.throws(() => db.prepare("UPDATE members SET role = 'Overlord'").run(), /CHECK constraint failed/);
      db.prepare('DELETE FROM members').run();
      assert.deepEqual(one('SELECT count(*) AS n FROM member_sessions'), { n: 0 }, 'sessions still cascade');
      assert.deepEqual(one('SELECT author_id FROM logs'), { author_id: null }, 'authors are still set to NULL');
      const indexes = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'members' AND sql IS NOT NULL").all() as { name: string }[])
        .map((index) => index.name).sort();
      assert.deepEqual(indexes, ['members_created', 'members_iam_traveller_id', 'members_username']);
    } finally {
      db.close();
    }
  });

  it('refuses a foreign-keys-off migration that breaks a reference, and keeps foreign keys on', () => {
    const db = new Database(':memory:');
    try {
      db.pragma('foreign_keys = ON');
      const migrations = [
        { version: 1, name: 'parents', sql: `CREATE TABLE parent (id TEXT PRIMARY KEY) STRICT;
          CREATE TABLE child (parent_id TEXT REFERENCES parent (id)) STRICT;
          INSERT INTO parent VALUES ('p'); INSERT INTO child VALUES ('p');` },
        { version: 2, name: 'broken', sql: 'DELETE FROM parent;', foreignKeysOff: true },
      ];
      assert.throws(() => runMigrations(db, undefined, migrations, 'Test'), /Test migration broken left 1 broken foreign key reference/);
      assert.equal(schemaVersion(db), 1, 'rolled back');
      assert.deepEqual(db.prepare('SELECT id FROM parent').all(), [{ id: 'p' }]);
      assert.equal(db.pragma('foreign_keys', { simple: true }), 1);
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
