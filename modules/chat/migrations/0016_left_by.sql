-- Who ended a person's place in a chat: the person themselves (they left) or whoever took them out. Empty on a place that ended before this was kept, which reads as taken out. Statements are split on
-- semicolons and comment lines are dropped, so comments carry no semicolons.
ALTER TABLE "chat_thread_member" ADD COLUMN "leftBy" TEXT;
