-- An agent's answer on its way to the chat (DESIGN-AGENTS-2.0 part 4). The row is written in the same step that marks the work done, and goes when the chat has the answer. What a killed server left here is posted at the next start.
-- post is the whole message as JSON, with who it speaks for. more_ids are the ids of the messages that carry the cards that did not fit, fixed here so a second try is the same messages.
CREATE TABLE IF NOT EXISTS engine_reply_outbox (
  message_id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL,
  agent_id TEXT NOT NULL,
  turn_id TEXT NOT NULL,
  post TEXT NOT NULL,
  more_ids TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS engine_reply_outbox_thread ON engine_reply_outbox (thread_id);
