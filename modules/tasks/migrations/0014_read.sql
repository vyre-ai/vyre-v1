-- What an agent had read when it wrote on a task (handlers/read-words.ts), and for whom. An agent in another chat may only give the task to people who can open all of it. A resource with no id is kept as ''.
CREATE TABLE IF NOT EXISTS "tasks_read" (
  "task_id" TEXT NOT NULL,
  "resource_type" TEXT NOT NULL,
  "resource_id" TEXT NOT NULL,
  "person" TEXT NOT NULL,
  PRIMARY KEY ("task_id", "resource_type", "resource_id", "person")
);
