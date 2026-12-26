-- The message whose work a wake goes on with, so every later yes stays in the talk the work began in (fresh-talk.ts).
ALTER TABLE engine_thread_queue ADD COLUMN ask_id TEXT;
