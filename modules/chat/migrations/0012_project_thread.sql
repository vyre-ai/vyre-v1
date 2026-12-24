-- Threads belong to a project (2.0 threads and data, slice T1). projectId is empty for a thread on its own. reach is project or people, empty meaning project. closedBy and closedHow say who marked it done and how. foldedInto names the thread a reply chain was folded into. movedFrom on a message names the reply thread it came from.
-- Statements are split on semicolons and comment lines are dropped, so comments carry no semicolons.
ALTER TABLE "chat_thread" ADD COLUMN "projectId" TEXT;
ALTER TABLE "chat_thread" ADD COLUMN "reach" TEXT;
ALTER TABLE "chat_thread" ADD COLUMN "closedBy" TEXT;
ALTER TABLE "chat_thread" ADD COLUMN "closedHow" TEXT;
ALTER TABLE "chat_thread" ADD COLUMN "foldedInto" TEXT;
ALTER TABLE "chat_message" ADD COLUMN "movedFrom" TEXT;
CREATE INDEX IF NOT EXISTS "chat_thread__project" ON "chat_thread" ("projectId");
CREATE INDEX IF NOT EXISTS "chat_thread__folded" ON "chat_thread" ("foldedInto");
CREATE INDEX IF NOT EXISTS "chat_message__moved" ON "chat_message" ("movedFrom");
