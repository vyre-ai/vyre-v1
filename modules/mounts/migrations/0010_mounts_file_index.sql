-- Asked by file: does a mounted drive hold this file (kernel law 6, host/src/seams/text-source.ts).
CREATE INDEX IF NOT EXISTS "mounts_item_file" ON "mounts_item" ("file_id");
