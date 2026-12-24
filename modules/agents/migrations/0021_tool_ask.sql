-- What an agent's owner has already been asked or told about its tool names, so nothing is said twice.
CREATE TABLE IF NOT EXISTS agents_tool_ask (key TEXT PRIMARY KEY, ownerId TEXT NOT NULL, taskId TEXT NOT NULL, at INTEGER NOT NULL);
