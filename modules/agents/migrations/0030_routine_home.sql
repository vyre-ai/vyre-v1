-- The chat an alarm was set in: it answers there. Filled by the server from the chat behind the call, never from what was sent.
CREATE TABLE IF NOT EXISTS "agents_routine_home" (
  "routineId" TEXT PRIMARY KEY,
  "threadId" TEXT NOT NULL
);
