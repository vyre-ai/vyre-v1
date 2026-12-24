-- Work an account limit stopped stays queued and does not start before this time (epoch ms).
ALTER TABLE engine_thread_queue ADD COLUMN held_until INTEGER;
CREATE INDEX IF NOT EXISTS engine_thread_queue_held ON engine_thread_queue (held_until) WHERE held_until IS NOT NULL AND state = 'queued';
-- The turn that last started for this row: one row can take more than one try.
ALTER TABLE engine_thread_queue ADD COLUMN turn_id TEXT;
CREATE INDEX IF NOT EXISTS engine_thread_queue_turn ON engine_thread_queue (turn_id) WHERE turn_id IS NOT NULL;
-- A wake its own clock makes again (a goal's): it does not wait for a full account as well.
ALTER TABLE engine_thread_queue ADD COLUMN own_clock INTEGER NOT NULL DEFAULT 0;
-- The time the chat was last told this work waits until, so it is not told the same again.
ALTER TABLE engine_thread_queue ADD COLUMN told_until INTEGER;
