-- The slides, in the order shown. `slide` is data only.
CREATE TABLE IF NOT EXISTS tv_slide (
  id TEXT PRIMARY KEY,
  spot INTEGER NOT NULL,
  slide TEXT NOT NULL
);
-- The TVs: waiting with a code, or let in. Only hashes of the code and of the TV's key are kept.
CREATE TABLE IF NOT EXISTS tv_screen (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL,
  secret TEXT NOT NULL,
  made INTEGER NOT NULL,
  paired_by TEXT,
  paired_at INTEGER,
  house TEXT NOT NULL DEFAULT ''
);
