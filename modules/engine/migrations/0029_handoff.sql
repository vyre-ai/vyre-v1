-- How far a message is for its agent (DESIGN-AGENTS-2.0 part 4). The queue row is the handoff, so there is no second list that could say something else. enqueued_at is when it was delivered, seen_at when the
-- turn began that has it, picked_at when the agent first did something with it, done_at when that turn ended. The first time stands when a turn runs again after a restart.
-- Nobody sees it in time: retried_at, lead_told_at and person_told_at say which step was taken, and each is taken once.
ALTER TABLE engine_thread_queue ADD COLUMN seen_at INTEGER;
ALTER TABLE engine_thread_queue ADD COLUMN picked_at INTEGER;
ALTER TABLE engine_thread_queue ADD COLUMN done_at INTEGER;
ALTER TABLE engine_thread_queue ADD COLUMN retried_at INTEGER;
ALTER TABLE engine_thread_queue ADD COLUMN lead_told_at INTEGER;
ALTER TABLE engine_thread_queue ADD COLUMN person_told_at INTEGER;
CREATE INDEX IF NOT EXISTS engine_queue_waiting ON engine_thread_queue (state, enqueued_at);
