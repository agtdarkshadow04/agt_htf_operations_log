-- The Manager role (#44, docs/PLAN.md §3): Traveller < Archivist < Manager. SQLite cannot change a CHECK constraint,
-- so members is rebuilt. Other tables reference members (sessions, logs, events, revisions, uploads), so the runner
-- applies this migration with foreign keys off (`foreignKeysOff` in server/db.ts): dropping the old table must neither
-- cascade nor set anything to NULL. The runner checks every foreign key before it commits.
CREATE TABLE members_new (
  id TEXT PRIMARY KEY NOT NULL,
  auth_source TEXT NOT NULL CHECK (auth_source IN ('local', 'agt_iam')),
  username TEXT CHECK (username IS NULL OR (
    length(username) BETWEEN 3 AND 64 AND username = lower(username) AND username NOT GLOB '*[^a-z0-9_.-]*'
  )),
  display_name TEXT NOT NULL CHECK (length(display_name) BETWEEN 1 AND 100),
  password_hash TEXT,
  role TEXT NOT NULL CHECK (role IN ('Traveller', 'Archivist', 'Manager')),
  is_active INTEGER NOT NULL CHECK (is_active IN (0, 1)),
  iam_traveller_id TEXT CHECK (iam_traveller_id IS NULL OR length(iam_traveller_id) BETWEEN 1 AND 200),
  iam_traveller_name TEXT CHECK (iam_traveller_name IS NULL OR length(iam_traveller_name) BETWEEN 1 AND 42),
  iam_permission TEXT CHECK (iam_permission IS NULL OR length(iam_permission) <= 200),
  iam_synced_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (auth_source <> 'local' OR (username IS NOT NULL AND password_hash IS NOT NULL)),
  CHECK (auth_source <> 'agt_iam' OR (username IS NULL AND password_hash IS NULL AND iam_traveller_id IS NOT NULL))
) STRICT;
INSERT INTO members_new (
  id, auth_source, username, display_name, password_hash, role, is_active, iam_traveller_id, iam_traveller_name,
  iam_permission, iam_synced_at, created_at, updated_at
)
SELECT id, auth_source, username, display_name, password_hash, role, is_active, iam_traveller_id, iam_traveller_name,
  iam_permission, iam_synced_at, created_at, updated_at
FROM members;
DROP TABLE members;
ALTER TABLE members_new RENAME TO members;
CREATE UNIQUE INDEX members_username ON members (username);
CREATE UNIQUE INDEX members_iam_traveller_id ON members (iam_traveller_id);
CREATE INDEX members_created ON members (created_at, id);
