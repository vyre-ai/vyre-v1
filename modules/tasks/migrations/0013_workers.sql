-- Who worked on a task (own-work.ts): every agent it was ever given to, and every agent that started it or handed it in. Kept when the task goes to somebody else, so that nobody approves their own work after handing it on.
CREATE TABLE IF NOT EXISTS "tasks_workers" (
  "task_id" TEXT NOT NULL,
  "worker" TEXT NOT NULL,
  PRIMARY KEY ("task_id", "worker")
);
INSERT OR IGNORE INTO "tasks_workers" ("task_id", "worker")
  SELECT "id", json_extract("assigned", '$.id') FROM "tasks_meta" WHERE "kind" = 'work' AND json_extract("assigned", '$.kind') IN ('agent', 'automation');
