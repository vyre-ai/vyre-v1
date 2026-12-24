-- The waits that ended while their agent was paused, with the note it is given when it is turned on again. The row goes when the agent starts.
CREATE TABLE IF NOT EXISTS engine_wait_held (run_id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, agent_id TEXT NOT NULL, person TEXT NOT NULL, note TEXT NOT NULL, at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS engine_wait_held_agent ON engine_wait_held (agent_id);
