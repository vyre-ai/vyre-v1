-- Work a person asked for and an agent did: the names of what it changed, kept 30 days, so the same work done again is noticed. No words of any message.
CREATE TABLE IF NOT EXISTS "automations_done" (
  "turn_id" TEXT NOT NULL PRIMARY KEY,
  "person" TEXT NOT NULL,
  "work" TEXT NOT NULL,
  "thread_id" TEXT NOT NULL,
  "at" INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS "automations_done_work" ON "automations_done" ("person", "work");
-- Work seen often enough to offer to run by itself, once per person and work. A "not now" stays, so it is not asked again.
CREATE TABLE IF NOT EXISTS "automations_noticed" (
  "person" TEXT NOT NULL,
  "work" TEXT NOT NULL,
  "thread_id" TEXT NOT NULL,
  "state" TEXT NOT NULL,
  "at" INTEGER NOT NULL,
  PRIMARY KEY ("person", "work")
);
