-- A line an agent waits for in a running command (line-watch.ts): one row per command with `untilLine`, for as long as the command runs. `after` is the terminal's own line cursor.
CREATE TABLE IF NOT EXISTS terminal_line_watches (
  watch_id TEXT PRIMARY KEY,
  terminal_id TEXT NOT NULL,
  run_id TEXT NOT NULL,
  armer TEXT NOT NULL,
  needle TEXT NOT NULL,
  skip TEXT NOT NULL,
  after INTEGER NOT NULL,
  boot TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS terminal_line_watches_run ON terminal_line_watches (run_id);
