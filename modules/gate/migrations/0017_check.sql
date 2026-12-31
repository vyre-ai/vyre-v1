-- A step the silent check stopped (gate.check), until its person says yes or it is a day old. "same" is a hash of the step, never its words; "message_id" is the last thing they had typed then, so only
-- something typed after it can be the yes. "line" is what the chat is told when the turn ends ("told"), and the yes must stand straight under it.
CREATE TABLE IF NOT EXISTS "gate_stopped" (
  "person" TEXT NOT NULL,
  "agent_id" TEXT NOT NULL,
  "thread_id" TEXT NOT NULL,
  "same" TEXT NOT NULL,
  "account" TEXT NOT NULL,
  "message_id" TEXT NOT NULL,
  "at" INTEGER NOT NULL,
  "line" TEXT NOT NULL,
  "told" INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY ("person", "thread_id", "same")
);
