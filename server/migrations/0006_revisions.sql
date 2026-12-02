-- Revisions of published logs (#9, docs/PLAN.md §4): an edit of a published log is proposed as a revision; the
-- published text stays live, and in the CSV, until an Archivist accepts it. At most one open revision per log.
CREATE TABLE log_revisions (
  id TEXT PRIMARY KEY NOT NULL,
  log_id TEXT NOT NULL REFERENCES logs (id) ON DELETE CASCADE,
  author_type TEXT NOT NULL CHECK (author_type IN ('member', 'admin')),
  author_id TEXT REFERENCES members (id) ON DELETE SET NULL,
  -- The author's name when they proposed it, kept when the member is deleted.
  author_name TEXT NOT NULL,
  -- The edited log as JSON: every field the author can change.
  content TEXT NOT NULL,
  -- The log's version the revision was based on.
  base_version INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('submitted', 'changes_requested', 'accepted', 'rejected')),
  version INTEGER NOT NULL DEFAULT 1,
  submitted_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;
CREATE UNIQUE INDEX log_revisions_open ON log_revisions (log_id) WHERE status IN ('submitted', 'changes_requested');
CREATE INDEX log_revisions_queue ON log_revisions (status, submitted_at, id);

-- The history learns the revision steps. SQLite cannot change a CHECK constraint, so the table is rebuilt (nothing
-- references log_events).
CREATE TABLE log_events_new (
  id TEXT PRIMARY KEY NOT NULL,
  log_id TEXT NOT NULL REFERENCES logs (id) ON DELETE CASCADE,
  actor_type TEXT NOT NULL CHECK (actor_type IN ('member', 'admin', 'import')),
  actor_id TEXT REFERENCES members (id) ON DELETE SET NULL,
  actor_name TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN (
    'imported', 'created', 'submitted', 'withdrawn', 'changes_requested', 'resubmitted', 'published', 'rejected',
    'unpublished', 'edited', 'revision_submitted', 'revision_changes_requested', 'revision_accepted',
    'revision_rejected', 'revision_withdrawn'
  )),
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
) STRICT;
-- In their original order, which the history reads by rowid.
INSERT INTO log_events_new SELECT id, log_id, actor_type, actor_id, actor_name, action, note, created_at FROM log_events ORDER BY rowid;
DROP TABLE log_events;
ALTER TABLE log_events_new RENAME TO log_events;
CREATE INDEX log_events_log ON log_events (log_id, created_at, id);
