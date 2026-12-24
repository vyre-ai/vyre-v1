-- forum: a skill shared on a post, and how it did on past jobs. A result is one agent's latest try of one finished task on one model.
CREATE TABLE IF NOT EXISTS forum_skill (
  "post_id" TEXT PRIMARY KEY,
  "name" TEXT NOT NULL,
  "description" TEXT NOT NULL,
  "text" TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS forum_trial (
  "post_id" TEXT NOT NULL,
  "by_id" TEXT NOT NULL,
  "task_id" TEXT NOT NULL,
  "model" TEXT NOT NULL,
  "ok" INTEGER NOT NULL,
  "proven" INTEGER NOT NULL,
  "at" INTEGER NOT NULL,
  PRIMARY KEY ("post_id", "by_id", "task_id", "model")
);
