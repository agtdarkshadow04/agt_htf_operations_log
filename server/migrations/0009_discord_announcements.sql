-- Discord announcements (#36): only a log's first publication is announced.
ALTER TABLE logs ADD COLUMN first_published_at TEXT;
-- Every log that is or ever was published counts as published already, so nothing from before the feature is announced.
UPDATE logs SET first_published_at = coalesce(
  (SELECT min(log_events.created_at) FROM log_events WHERE log_events.log_id = logs.id AND log_events.action = 'published'),
  published_at,
  updated_at
)
WHERE status = 'published' OR published_at IS NOT NULL
  OR EXISTS (SELECT 1 FROM log_events WHERE log_events.log_id = logs.id AND log_events.action = 'published');

-- The outbox: a publication writes a row in its own transaction; a background job sends it. last_error holds a code,
-- never a response body or the webhook URL.
CREATE TABLE log_announcements (
  id TEXT PRIMARY KEY NOT NULL,
  log_id TEXT NOT NULL REFERENCES logs (id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('pending', 'sent', 'failed')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_attempt_at TEXT NOT NULL,
  last_error TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;
CREATE INDEX log_announcements_pending ON log_announcements (next_attempt_at) WHERE status = 'pending';
CREATE INDEX log_announcements_log ON log_announcements (log_id);
