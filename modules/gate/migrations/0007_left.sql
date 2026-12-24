-- What an agent left undone in a chat on Never ask (design part 28): one line per person, agent, chat and thing. The same thing again only counts up.
-- "same" is a hash that tells one thing from another. The row never holds what the agent wanted to send, and the words of a question stay in the chat.
CREATE TABLE IF NOT EXISTS "gate_left" (
  "id" TEXT PRIMARY KEY,
  "person" TEXT NOT NULL,
  "agent_id" TEXT NOT NULL,
  "thread_id" TEXT NOT NULL,
  "what" TEXT NOT NULL,
  "cap" TEXT NOT NULL,
  "same" TEXT NOT NULL,
  "act" TEXT,
  "words" TEXT,
  "message_id" TEXT,
  "outside" INTEGER NOT NULL DEFAULT 0,
  "times" INTEGER NOT NULL DEFAULT 1,
  "at" INTEGER NOT NULL,
  UNIQUE ("person", "agent_id", "thread_id", "what", "cap", "same")
);
CREATE INDEX IF NOT EXISTS "gate_left_person" ON "gate_left" ("person", "at");
