-- A message waiting while the small model picks who answers it, or waiting behind one that is (pick-who.ts). event is the message.received event as chat sent it, cleared once the engine has the message:
-- after that the row only says who was picked, so a replayed message is never asked about twice.
CREATE TABLE IF NOT EXISTS engine_pick_wait (message_id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, state TEXT NOT NULL, agent_id TEXT, at INTEGER NOT NULL, event TEXT, tries INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS engine_pick_wait_open ON engine_pick_wait (thread_id) WHERE event IS NOT NULL;
