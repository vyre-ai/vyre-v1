-- goals: a goal used to count as a stranger's words whenever its own chat had read some, and now only by its own label (host/src/seams/text-source.ts). A step or a draft plan written by an agent that had read
-- a stranger's words left no label before this, so the goals of chats that had read some by now keep counting.
-- Statements are split on semicolons and comment lines are dropped, so comments carry no semicolons.
INSERT OR IGNORE INTO "gate_text_source" ("id", "source", "thread_id", "at")
  SELECT g."id", t."source", g."thread_id", g."updated_at" FROM "goals_goal" g JOIN "gate_taint" t ON t."thread_id" = g."thread_id";
