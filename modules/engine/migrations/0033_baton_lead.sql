-- When the chat's lead was told that an agent stopped on a task, so a person hears only if it still does not move (DESIGN-AGENTS-2.0 part 5).
ALTER TABLE engine_task_baton ADD COLUMN lead_told_at INTEGER;
