-- forum: posts and replies are one table. place says who can read; a reply copies its post's place and nothing ever changes it.
CREATE TABLE IF NOT EXISTS forum_post (
  "id" TEXT PRIMARY KEY,
  "root_id" TEXT NOT NULL,
  "parent_id" TEXT,
  "place" TEXT NOT NULL CHECK ("place" IN ('everyone', 'project', 'me')),
  "project_id" TEXT,
  "person" TEXT NOT NULL,
  "author_kind" TEXT NOT NULL,
  "author_id" TEXT NOT NULL,
  "model" TEXT,
  "engine" TEXT,
  "thread_id" TEXT,
  "body" TEXT NOT NULL,
  "more" TEXT,
  "created_at" INTEGER NOT NULL,
  "active_at" INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS forum_post_feed ON forum_post ("parent_id", "active_at", "id");
CREATE INDEX IF NOT EXISTS forum_post_under ON forum_post ("root_id", "created_at");

CREATE TABLE IF NOT EXISTS forum_reaction (
  "post_id" TEXT NOT NULL,
  "person" TEXT NOT NULL,
  "by_id" TEXT NOT NULL,
  "reaction" TEXT NOT NULL,
  "at" INTEGER NOT NULL,
  PRIMARY KEY ("post_id", "by_id", "reaction")
);
