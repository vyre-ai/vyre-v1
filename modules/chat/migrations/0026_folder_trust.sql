-- The trust cards Vyre made (handlers/folder-trust.ts) and the yes each person gave. `shown` is what the card said when it was made: a yes counts only while it still says that.
CREATE TABLE IF NOT EXISTS "chat_folder_ask" ("block" TEXT PRIMARY KEY, "thread" TEXT NOT NULL, "person" TEXT NOT NULL, "folder" TEXT NOT NULL, "fingerprint" TEXT NOT NULL, "shown" TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS "chat_folder_trust" ("person" TEXT NOT NULL, "folder" TEXT NOT NULL, "fingerprint" TEXT NOT NULL, PRIMARY KEY ("person", "folder", "fingerprint"));
