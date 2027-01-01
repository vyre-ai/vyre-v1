-- gate_redo: a chat where the automatic reviewer sent this person's work back. Nothing of theirs goes out from it without asking until they type there again.
CREATE TABLE IF NOT EXISTS "gate_redo" (
  "thread_id" TEXT NOT NULL,
  "person" TEXT NOT NULL,
  "at" INTEGER NOT NULL,
  PRIMARY KEY ("thread_id", "person")
);
