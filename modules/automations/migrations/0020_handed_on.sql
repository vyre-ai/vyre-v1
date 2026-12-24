-- Automations that got a new owner because their person left: which wait for the new owner to turn them on, and the task that says so.
CREATE TABLE IF NOT EXISTS "automations_handed_on" (
  "automation_id" TEXT PRIMARY KEY,
  "person" TEXT NOT NULL,
  "owner" TEXT NOT NULL,
  "off" INTEGER NOT NULL,
  "at" INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS "automations_handed_task" (
  "person" TEXT NOT NULL,
  "owner" TEXT NOT NULL,
  "task_id" TEXT NOT NULL,
  "said" TEXT NOT NULL,
  PRIMARY KEY ("person", "owner")
);
