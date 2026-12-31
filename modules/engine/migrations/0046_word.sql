-- Whose word a waiting piece of work is, and what they began it with (word.ts). Empty: nobody's. word_look: words from outside may have had a hand in it, so its serious steps are looked at first.
ALTER TABLE engine_thread_queue ADD COLUMN word_by TEXT;
ALTER TABLE engine_thread_queue ADD COLUMN word_root TEXT;
ALTER TABLE engine_thread_queue ADD COLUMN word_look INTEGER NOT NULL DEFAULT 0;
-- The turn that had no account: what goes on after the person's answer is that work.
ALTER TABLE engine_unblock ADD COLUMN row_qseq INTEGER;
CREATE TABLE IF NOT EXISTS engine_word (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL,
  word_by TEXT NOT NULL,
  word_root TEXT NOT NULL,
  word_look INTEGER NOT NULL DEFAULT 0,
  at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS engine_word_at ON engine_word (at);
