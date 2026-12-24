-- How far the clock got in each schedule of an automation, known by its times: with other times it is another schedule, and starts from the change.
-- trying: the planned time whose start failed and is tried again.
CREATE TABLE IF NOT EXISTS "automations_schedule_cursors" (
  "automation_id" TEXT NOT NULL,
  "plan" TEXT NOT NULL,
  "cursor_ms" INTEGER NOT NULL,
  "trying" INTEGER,
  PRIMARY KEY ("automation_id", "plan")
);
-- Planned times of one schedule that passed without a run since the last one that started: how many, the newest, why, up to which time they are counted, and whether the owner was told.
CREATE TABLE IF NOT EXISTS "automations_missed" (
  "automation_id" TEXT NOT NULL,
  "plan" TEXT NOT NULL,
  "count" INTEGER NOT NULL,
  "last_at" INTEGER,
  "reason" TEXT NOT NULL,
  "counted_to" INTEGER NOT NULL,
  "told" INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY ("automation_id", "plan")
);
-- before_update: its place in time is from before schedules were known apart; the clock's first look uses that up. asked_plan: the schedule the open request is about.
ALTER TABLE "automations_schedule_state" ADD COLUMN "before_update" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "automations_schedule_state" ADD COLUMN "asked_plan" TEXT;
UPDATE "automations_schedule_state" SET "before_update" = 1;
-- How many times in a row it failed.
ALTER TABLE "automations_trouble" ADD COLUMN "failures" INTEGER NOT NULL DEFAULT 1;
