-- Messages that are a person's own answer but not their own words: a pressed option, or a plain yes after outside words. Read only to put a question in front of that person, never as their order.
CREATE TABLE IF NOT EXISTS engine_pressed_message (
  message_id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL,
  at INTEGER NOT NULL
);
