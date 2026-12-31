-- What the Runs of an automation changed, so that later news about it, or news that follows from it, does not start the same automation again (trigger "Something happens").
-- key is the subject of an event ("file/fil_a1") or the trace it belongs to ("trace/..."). A row goes when a person changes the thing by hand, or after 30 days.
CREATE TABLE IF NOT EXISTS "automations_touched" (
  "automation_id" TEXT NOT NULL,
  "key" TEXT NOT NULL,
  "depth" INTEGER NOT NULL,
  "at" INTEGER NOT NULL,
  PRIMARY KEY ("key", "automation_id")
);
CREATE INDEX IF NOT EXISTS "automations_touched_at" ON "automations_touched" ("at");
