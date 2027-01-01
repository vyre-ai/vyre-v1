-- A swarm: one job over a list, done by helpers in waves. The queue is here so a restart goes on, and only task_id binds the person's Start to a swarm.
CREATE TABLE IF NOT EXISTS engine_swarm (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL,
  agent_id TEXT NOT NULL,
  asker TEXT NOT NULL,
  title TEXT NOT NULL,
  instruction TEXT NOT NULL,
  items_json TEXT NOT NULL,
  per_helper INTEGER NOT NULL,
  at_once INTEGER NOT NULL,
  max_micros INTEGER,
  max_helpers INTEGER NOT NULL,
  task_id TEXT,
  state TEXT NOT NULL,
  why TEXT,
  reported INTEGER NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS engine_swarm_thread ON engine_swarm (thread_id, state);
CREATE INDEX IF NOT EXISTS engine_swarm_task ON engine_swarm (task_id);

-- One row for every helper a swarm has started: n is the part of the list it does, empty for a helper that a member started itself (it only takes a place in the count).
CREATE TABLE IF NOT EXISTS engine_swarm_helper (
  id TEXT PRIMARY KEY,
  swarm_id TEXT NOT NULL,
  n INTEGER,
  title TEXT NOT NULL,
  thread_id TEXT,
  state TEXT NOT NULL,
  claimed INTEGER NOT NULL,
  words TEXT,
  word_json TEXT,
  at INTEGER NOT NULL,
  -- tool calls it has made: a plan measures no money, so this is its bound
  steps INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS engine_swarm_helper_swarm ON engine_swarm_helper (swarm_id);
CREATE INDEX IF NOT EXISTS engine_swarm_helper_thread ON engine_swarm_helper (thread_id);
CREATE INDEX IF NOT EXISTS engine_usage_thread ON engine_usage (thread_id);
-- Chats where a tool call that changes something was started: such a part of a swarm is never run a second time by itself (an email would go out twice).
CREATE TABLE IF NOT EXISTS engine_thread_acted (
  thread_id TEXT PRIMARY KEY,
  at INTEGER NOT NULL
);
