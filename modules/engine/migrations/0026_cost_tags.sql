-- Every cost row says which project, which chat and which tool or key the money went through (L59: count every real dollar, show it once).
-- engine_usage keeps one row per turn: it gains the project and the tool the turn paid through (a model key, or a plan, which costs nothing).
-- engine_tool_cost holds the money a paid tool cost (a connector that sends email, scrapes, texts or calls), one row per charge.
-- An ALTER that was already applied says duplicate column and is not a failure. Comments carry no semicolons.
ALTER TABLE engine_usage ADD COLUMN project_id TEXT;
ALTER TABLE engine_usage ADD COLUMN tool TEXT;
CREATE INDEX IF NOT EXISTS engine_usage_project ON engine_usage (project_id, at);
CREATE TABLE IF NOT EXISTS engine_tool_cost (
  id TEXT PRIMARY KEY,
  turn_id TEXT,
  thread_id TEXT,
  project_id TEXT,
  agent_id TEXT,
  person_id TEXT NOT NULL,
  tool TEXT NOT NULL,
  cost_micros INTEGER NOT NULL,
  estimated INTEGER NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS engine_tool_cost_project ON engine_tool_cost (project_id, at);
