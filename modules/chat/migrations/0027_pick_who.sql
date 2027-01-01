-- The chats whose people let Vyre pick who answers a message that names nobody (threads.set_pick_who). Off unless a row is here.
CREATE TABLE IF NOT EXISTS "chat_pick_who" ("thread" TEXT PRIMARY KEY, "person" TEXT NOT NULL, "at" INTEGER NOT NULL);
