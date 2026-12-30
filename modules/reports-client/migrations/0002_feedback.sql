-- Feedback: the project it all lands in, and one row per fault of Vyre's own.
-- A fault row holds the action id, the error code, a count and times. Never words, names, files or secrets.
CREATE TABLE IF NOT EXISTS reports_client_home (
  k TEXT PRIMARY KEY,
  v TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS reports_client_fault (
  fault TEXT PRIMARY KEY,
  times INTEGER NOT NULL,
  first_at INTEGER NOT NULL,
  last_at INTEGER NOT NULL,
  task_id TEXT
);
