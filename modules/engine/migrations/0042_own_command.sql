-- A shell job the engine left running is a command, not a helper: the work beside the chat shows each as what it is.
ALTER TABLE engine_own_subagent ADD COLUMN command INTEGER NOT NULL DEFAULT 0;
