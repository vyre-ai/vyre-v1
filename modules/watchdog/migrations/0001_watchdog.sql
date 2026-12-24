-- watchdog: the rules people wrote in plain words. check_json is what code checks; it is made from the words when the rule is added and never changes.
-- told_key names the period (or the case) its writer was already told about, so they hear of it once.
-- read_to is up to when the rule was really read: a day that ended after it is read once more, so money spent just before midnight is not missed.
CREATE TABLE IF NOT EXISTS watchdog_rule (
  "id" TEXT PRIMARY KEY,
  "scope" TEXT NOT NULL CHECK ("scope" IN ('space', 'project', 'thread')),
  "scope_id" TEXT NOT NULL,
  "project_id" TEXT,
  "text" TEXT NOT NULL,
  "check_json" TEXT NOT NULL,
  "author" TEXT NOT NULL,
  "created_at" INTEGER NOT NULL,
  "state" TEXT NOT NULL DEFAULT 'new',
  "told_key" TEXT,
  "read_to" INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS watchdog_rule_scope ON watchdog_rule ("scope", "scope_id", "created_at");
