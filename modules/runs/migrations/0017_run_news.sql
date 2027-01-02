-- What woke a Run that a watcher on news started: which news, and the thing it is about. Ids only. One row per such Run.
CREATE TABLE IF NOT EXISTS "runs_news" (
  "run_id" TEXT PRIMARY KEY,
  "event" TEXT NOT NULL,
  "thing_type" TEXT NOT NULL,
  "thing_id" TEXT NOT NULL,
  "record_type" TEXT
);
