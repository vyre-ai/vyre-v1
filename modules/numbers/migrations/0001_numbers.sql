-- The company's meanings, one row per number; earlier versions are kept.
CREATE TABLE IF NOT EXISTS numbers_meaning (
  key TEXT NOT NULL,
  version INTEGER NOT NULL,
  name TEXT NOT NULL,
  sentence TEXT NOT NULL,
  rule TEXT NOT NULL,
  keeper TEXT,
  approved_by TEXT NOT NULL,
  approved_at INTEGER NOT NULL,
  PRIMARY KEY (key, version)
);
-- Suggestions wait beside each other; only your own newer one takes the place of your older one.
CREATE TABLE IF NOT EXISTS numbers_suggestion (
  id TEXT PRIMARY KEY,
  key TEXT NOT NULL,
  name TEXT NOT NULL,
  sentence TEXT NOT NULL,
  rule TEXT NOT NULL,
  keeper TEXT,
  by_id TEXT NOT NULL,
  for_id TEXT NOT NULL,
  at INTEGER NOT NULL,
  UNIQUE (key, by_id, for_id)
);
CREATE TABLE IF NOT EXISTS numbers_personal (
  key TEXT NOT NULL,
  person TEXT NOT NULL,
  sentence TEXT NOT NULL,
  rule TEXT NOT NULL,
  PRIMARY KEY (key, person)
);
-- Every number a person typed in is kept; the newest for a day is the one that counts.
CREATE TABLE IF NOT EXISTS numbers_reading (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  key TEXT NOT NULL,
  day TEXT NOT NULL,
  value REAL NOT NULL,
  by_id TEXT NOT NULL,
  at INTEGER NOT NULL
);
-- The Mondays the waiting suggestions were already brought up.
CREATE TABLE IF NOT EXISTS numbers_review (day TEXT PRIMARY KEY);
