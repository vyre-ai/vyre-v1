-- A message that is only an answer on a question or plan card: the person's own act, but not words they typed.
ALTER TABLE engine_typed_message ADD COLUMN card INTEGER NOT NULL DEFAULT 0;
