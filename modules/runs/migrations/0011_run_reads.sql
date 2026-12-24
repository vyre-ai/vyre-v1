-- The record that set a Run off. Its values may be written into any step, so only somebody who may read it is shown what the steps held.
CREATE TABLE IF NOT EXISTS "runs_reads" (
  "run_id" TEXT PRIMARY KEY,
  "type" TEXT NOT NULL,
  "record_id" TEXT NOT NULL,
  "fields" TEXT NOT NULL
);
