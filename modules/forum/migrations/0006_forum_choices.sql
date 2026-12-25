-- forum: a question can offer choices, and each reader picks one.
ALTER TABLE forum_post ADD COLUMN "choices" TEXT;
CREATE TABLE forum_pick ("post_id" TEXT NOT NULL, "person" TEXT NOT NULL, "by_id" TEXT NOT NULL, "choice" INTEGER NOT NULL, "at" INTEGER NOT NULL, PRIMARY KEY ("post_id", "by_id"));
