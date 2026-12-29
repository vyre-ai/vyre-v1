-- Send by itself (TRUST-2.0): only a send that went as the agent wrote it counts towards the offer. 1 once the card's words changed before the yes.
ALTER TABLE "gate_holds" ADD COLUMN "edited" INTEGER;
-- and who has written in a chat since words from outside were last read there: a rule to send by itself waits until the person who made it has
CREATE TABLE IF NOT EXISTS "gate_spoke" (
  "thread_id" TEXT NOT NULL,
  "person" TEXT NOT NULL,
  PRIMARY KEY ("thread_id", "person")
);
