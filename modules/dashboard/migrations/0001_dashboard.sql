-- One draft per person.
CREATE TABLE IF NOT EXISTS dashboard_draft (
  person TEXT PRIMARY KEY,
  page TEXT NOT NULL,
  at INTEGER NOT NULL
);
-- Which draft an agent wrote: the one with this person and time. Any other draft is the person's own.
CREATE TABLE IF NOT EXISTS dashboard_agent_draft (
  person TEXT PRIMARY KEY,
  at INTEGER NOT NULL
);
-- The company's page; the newest version is the one shown, earlier ones are kept.
CREATE TABLE IF NOT EXISTS dashboard_shared (
  version INTEGER PRIMARY KEY,
  page TEXT NOT NULL,
  by_id TEXT NOT NULL,
  at INTEGER NOT NULL
);
