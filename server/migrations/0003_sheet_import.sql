-- The sheet import (#11): which sheet row a log came from, so that a second import of the same file adds nothing, and
-- the sheet's admin note, which is private (never in the public API or the published CSV). Existing logs get neither.
ALTER TABLE logs ADD COLUMN import_key TEXT;
ALTER TABLE logs ADD COLUMN admin_note TEXT NOT NULL DEFAULT '';
CREATE UNIQUE INDEX logs_import_key ON logs (import_key);
