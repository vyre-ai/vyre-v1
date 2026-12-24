-- Plan criteria and Decisions (Vyre 2.0, ENGINE.md "The centre"). Both are written things of a goal, kept here so a goal's pages read them without the model.
-- goals_criterion: what proves one piece of the plan done ("Done when"), written before the work by whoever set it. Only that person may change them; the worker may not.
-- Every statement is one CREATE, as in 0001_goals.sql: projections.ts runs the list one by one when a table is missing.

CREATE TABLE IF NOT EXISTS "goals_criterion" (
  "goal_id" TEXT NOT NULL,
  "task_id" TEXT NOT NULL,
  "idx" INTEGER NOT NULL,
  "text" TEXT NOT NULL,
  "how" TEXT NOT NULL DEFAULT '',
  "met" INTEGER NOT NULL DEFAULT 0,
  "met_at" INTEGER,
  "met_by" TEXT,
  "evidence" TEXT,
  "set_by" TEXT NOT NULL,
  "set_at" INTEGER NOT NULL,
  PRIMARY KEY ("goal_id", "task_id", "idx")
);

-- goals_board: the goal's open questions, decisions and facts, append only. Each carries who wrote it, when, and its evidence (a ledger record or a file).
-- A fact that disagrees with an earlier one points at it in "clash"; a decision that answers a question points at it in "answers".
CREATE TABLE IF NOT EXISTS "goals_board" (
  "goal_id" TEXT NOT NULL,
  "seq" INTEGER NOT NULL,
  "id" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "text" TEXT NOT NULL,
  "by" TEXT NOT NULL,
  "at" INTEGER NOT NULL,
  "ev_kind" TEXT,
  "ev_id" TEXT,
  "ev_note" TEXT,
  "clash" TEXT,
  "answers" TEXT,
  PRIMARY KEY ("goal_id", "seq")
);
