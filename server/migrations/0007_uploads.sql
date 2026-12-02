-- Uploaded images (#10, DATA-9, SEC-9): the file is stored as uploads/<id>.<extension> under the data directory, never
-- in the database; the row keeps its detected type, size, SHA-256 and dimensions.
CREATE TABLE uploads (
  id TEXT PRIMARY KEY NOT NULL,
  -- The member who uploaded it; NULL once that member is deleted.
  owner_id TEXT REFERENCES members (id) ON DELETE SET NULL,
  mime_type TEXT NOT NULL CHECK (mime_type IN ('image/png', 'image/jpeg', 'image/webp', 'image/gif')),
  extension TEXT NOT NULL CHECK (extension IN ('png', 'jpg', 'webp', 'gif')),
  size INTEGER NOT NULL CHECK (size > 0),
  sha256 TEXT NOT NULL CHECK (length(sha256) = 64),
  width INTEGER NOT NULL CHECK (width > 0),
  height INTEGER NOT NULL CHECK (height > 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;
CREATE INDEX uploads_created ON uploads (created_at);

-- An image of a log is a URL or an upload. An upload's url is its path on this app (/uploads/<id>.<extension>), and
-- upload_id links the row, so an upload in use can never be deleted.
ALTER TABLE log_images ADD COLUMN upload_id TEXT REFERENCES uploads (id);
CREATE INDEX log_images_upload ON log_images (upload_id) WHERE upload_id IS NOT NULL;
