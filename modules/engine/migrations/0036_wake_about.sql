-- The one thing a wake is for (ids only), so repeats of it are counted after a restart too.
ALTER TABLE engine_thread_queue ADD COLUMN about TEXT;
