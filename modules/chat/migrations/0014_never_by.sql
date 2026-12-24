-- Never ask (design part 28). `neverBy` is the person whose own press turned Never ask on for this chat, and it counts only for that person. Empty in every other mode.
-- Statements are split on semicolons and comment lines are dropped, so comments carry no semicolons.
ALTER TABLE "chat_thread" ADD COLUMN "neverBy" TEXT;
