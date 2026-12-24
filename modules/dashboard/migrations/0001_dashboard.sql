-- One draft per person.
CREATE TABLE IF NOT EXISTS dashboard_draft (
  person TEXT PRIMARY KEY,
  page TEXT NOT NULL,
  at INTEGER NOT NULL
);
-- The company's page; the newest version is the one shown, earlier ones are kept.
CREATE TABLE IF NOT EXISTS dashboard_shared (
  version INTEGER PRIMARY KEY,
  page TEXT NOT NULL,
  by_id TEXT NOT NULL,
  at INTEGER NOT NULL
);
