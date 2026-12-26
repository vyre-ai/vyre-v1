-- A new agent says hello once: which agent has been asked to, and in which chat (ids only).
CREATE TABLE IF NOT EXISTS engine_hello (agent_id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, at INTEGER NOT NULL);
