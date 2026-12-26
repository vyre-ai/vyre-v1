-- The one question per automation that still ran on UTC when its person's zone became known: which task asked it, and whom.
CREATE TABLE IF NOT EXISTS "automations_zone_ask" (
  "crons" TEXT NOT NULL,
  "task_id" TEXT NOT NULL PRIMARY KEY,
  "automation_id" TEXT NOT NULL UNIQUE,
  "person" TEXT NOT NULL,
  "zone" TEXT NOT NULL
);
