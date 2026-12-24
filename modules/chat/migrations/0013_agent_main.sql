-- A person's one main chat with an agent (2.0). It only remembers which chat that is, and the chat itself says whether it still counts.
-- Statements are split on semicolons and comment lines are dropped, so comments carry no semicolons.
CREATE TABLE IF NOT EXISTS "chat_agent_main" (
  "person" TEXT NOT NULL,
  "agentId" TEXT NOT NULL,
  "thread" TEXT NOT NULL,
  PRIMARY KEY ("person", "agentId")
);
CREATE INDEX IF NOT EXISTS "chat_agent_main__thread" ON "chat_agent_main" ("thread");
