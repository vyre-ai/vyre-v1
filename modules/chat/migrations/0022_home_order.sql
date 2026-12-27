-- Words a person typed on Home to their own agent (handlers/own-thread.ts), kept when they are said. Only these can get a thread of their own when the agent starts to act.
-- "job" is that thread once it is open. "stays" 1: the work goes on in the main chat, and that is not decided again.
-- "words" is the same message in that thread: the two are one order.
-- "told": how the job ended, as the line on Home said it (handlers/home-result.ts).
CREATE TABLE IF NOT EXISTS "chat_home_order" ("message" TEXT PRIMARY KEY, "job" TEXT, "stays" INTEGER NOT NULL DEFAULT 0, "told" TEXT, "words" TEXT);
CREATE INDEX IF NOT EXISTS "chat_home_order__job" ON "chat_home_order" ("job");
