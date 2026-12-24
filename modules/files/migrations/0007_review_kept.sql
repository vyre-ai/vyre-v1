-- files: a file with parts hidden from AI whose text changed waits for a new review. Until then agents keep the last version a person looked at, with the marks as they were on it.
CREATE TABLE IF NOT EXISTS files_review_kept (
  file_id TEXT PRIMARY KEY,
  version INTEGER NOT NULL,           -- the file version agents keep
  marks TEXT NOT NULL,                -- JSON, the redactions and highlights on that version (lib/redact.ts Mark)
  by TEXT,                            -- who marked it reviewed; NULL when nobody did (an Available file with a part hidden)
  at INTEGER NOT NULL
);
