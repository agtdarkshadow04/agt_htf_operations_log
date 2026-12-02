-- Writing and review (#9): who wrote each log, and each log's history. The history replaces the sheet import's
-- private admin_note (#11): an imported log with a note gets an `imported` event carrying it.
ALTER TABLE logs ADD COLUMN author_id TEXT REFERENCES members (id) ON DELETE SET NULL;
CREATE INDEX logs_author ON logs (author_id, updated_at);
-- The review queue: submitted logs, oldest submission first (API-8).
CREATE INDEX logs_queue ON logs (status, submitted_at, id);

-- A log's history (docs/PLAN.md §4), shown to its author and to Archivists. Append-only: events are never changed.
CREATE TABLE log_events (
  id TEXT PRIMARY KEY NOT NULL,
  log_id TEXT NOT NULL REFERENCES logs (id) ON DELETE CASCADE,
  actor_type TEXT NOT NULL CHECK (actor_type IN ('member', 'admin', 'import')),
  actor_id TEXT REFERENCES members (id) ON DELETE SET NULL,
  -- The actor's name when it happened, kept when the member is deleted.
  actor_name TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN (
    'imported', 'created', 'submitted', 'withdrawn', 'changes_requested', 'resubmitted', 'published', 'rejected',
    'unpublished', 'edited'
  )),
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
) STRICT;
CREATE INDEX log_events_log ON log_events (log_id, created_at, id);

INSERT INTO log_events (id, log_id, actor_type, actor_id, actor_name, action, note, created_at)
  SELECT lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-'
      || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6))),
    id, 'import', NULL, 'Sheet import', 'imported', admin_note, created_at
  FROM logs WHERE import_key IS NOT NULL;

ALTER TABLE logs DROP COLUMN admin_note;
