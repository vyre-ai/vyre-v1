-- terminal: cleaning up what an agent leaves. When a tab was last used from which chat and when its job ended (tab-tidy.ts), and the time each computer was last used, kept across restarts (use-clock.ts).
CREATE TABLE IF NOT EXISTS terminal_tab_use (
  terminal_id TEXT PRIMARY KEY,
  thread_id TEXT,
  ended_at INTEGER
);
CREATE TABLE IF NOT EXISTS terminal_last_use (
  agent_id TEXT PRIMARY KEY,
  touched_at INTEGER NOT NULL
);
-- the chat a background job was started from, so a project can list the jobs that are its own
CREATE TABLE IF NOT EXISTS terminal_job_thread (
  job_id TEXT PRIMARY KEY,
  agent_id TEXT NOT NULL,
  thread_id TEXT NOT NULL
);
