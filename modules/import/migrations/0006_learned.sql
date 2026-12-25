-- What the owner's own AI understood from how their newest imported chats began (sessions.learn): one answer for each owner. "chats" is a hash of the chats it was read from, so the same chats
-- are never read twice. The answer holds names and conversation ids only; dates and counts are read fresh. Deleting an imported session drops the row.
CREATE TABLE IF NOT EXISTS "import_learned" (
  "spaceId" TEXT NOT NULL,
  "owner" TEXT NOT NULL,
  "chats" TEXT NOT NULL,
  "answer" TEXT NOT NULL,
  "at" INTEGER NOT NULL,
  PRIMARY KEY("spaceId", "owner")
);
-- Imported chats whose work the owner settled (sessions.settle_work): made a project, or left out. Kept by chat and not by name, because the AI may name the same work differently next time.
CREATE TABLE IF NOT EXISTS "import_settled" (
  "spaceId" TEXT NOT NULL,
  "owner" TEXT NOT NULL,
  "conversationId" TEXT NOT NULL,
  "at" INTEGER NOT NULL,
  PRIMARY KEY("spaceId", "owner", "conversationId")
);
