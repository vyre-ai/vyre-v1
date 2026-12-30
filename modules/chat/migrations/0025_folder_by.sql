-- The folder a person put a chat in, kept when they did it (handlers/folder-by.ts): the chat\x27s agent may read and save there for them (Req.lent).
-- A folder an agent put a chat in is never written here, so no agent can lend itself one. It counts only while the chat is still in that folder.
CREATE TABLE IF NOT EXISTS "chat_folder_by" ("thread" TEXT PRIMARY KEY, "folder" TEXT NOT NULL, "person" TEXT NOT NULL);
