-- Each model step writes its own cost row at settle (K9): one row per step, carrying the turn id, the project the door stamped on the step, the tool or key and the usage.
-- A turn's own total (engine_usage) stays as the sum of its steps, so readers of it need no change, and the turn-end total is not added again for a turn that has step rows.
-- engine_tool_cost also keeps a row with no amount (a priced host answered without a figure): unknown_cost marks it, and it never adds to a total or a limit.
-- An ALTER that was already applied says duplicate column and is not a failure. Comments carry no semicolons.
CREATE TABLE IF NOT EXISTS engine_step_usage (
  turn_id TEXT NOT NULL,
  step_id TEXT NOT NULL,
  thread_id TEXT,
  agent_id TEXT,
  person_id TEXT NOT NULL,
  project_id TEXT,
  tool TEXT,
  model TEXT NOT NULL,
  tokens_in INTEGER NOT NULL,
  tokens_out INTEGER NOT NULL,
  cost_micros INTEGER NOT NULL,
  at INTEGER NOT NULL,
  PRIMARY KEY (turn_id, step_id)
);
CREATE INDEX IF NOT EXISTS engine_step_usage_project ON engine_step_usage (project_id, at);
ALTER TABLE engine_tool_cost ADD COLUMN unknown_cost INTEGER NOT NULL DEFAULT 0;
