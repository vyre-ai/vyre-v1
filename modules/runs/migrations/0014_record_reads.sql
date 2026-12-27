-- The records a Run was handed values from by an older Run. A single word of a record does not name it, so it is written down here; only somebody who may read them all is shown what the steps held.
CREATE TABLE IF NOT EXISTS "runs_record_reads" (
  "run_id" TEXT NOT NULL,
  "type" TEXT NOT NULL,
  "record_id" TEXT NOT NULL,
  "fields" TEXT NOT NULL,
  PRIMARY KEY ("run_id", "type", "record_id")
);
