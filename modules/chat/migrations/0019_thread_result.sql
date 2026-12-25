-- What came out of a done thread, in a line, as whoever closed it wrote it. Empty when nobody said, and emptied when the thread opens again.
-- Statements are split on semicolons and comment lines are dropped, so comments carry no semicolons.
ALTER TABLE "chat_thread" ADD COLUMN "result" TEXT;
