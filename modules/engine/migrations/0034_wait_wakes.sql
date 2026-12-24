-- The waits whose agent was started again. An event can come twice after a crash; the agent starts once.
CREATE TABLE IF NOT EXISTS engine_wait_wakes (run_id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, at INTEGER NOT NULL);
