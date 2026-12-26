-- who a post tells: the people and agents it names, and the agent it answers. Decided once, when it is saved.
ALTER TABLE "forum_post" ADD COLUMN "told" TEXT;
