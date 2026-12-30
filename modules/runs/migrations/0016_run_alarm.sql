-- What woke a Run that an alarm started: the mail that arrived, or the server check that went down. Ids only. One row per such Run.
CREATE TABLE IF NOT EXISTS "runs_alarm" (
  "run_id" TEXT PRIMARY KEY,
  "mailbox_id" TEXT,
  "message_id" TEXT,
  "check_key" TEXT
);
