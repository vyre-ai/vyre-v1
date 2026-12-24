-- A file on a post is a copy that lives with it: who may open it is whoever may read the post.
CREATE TABLE IF NOT EXISTS forum_file (
  "id" TEXT PRIMARY KEY,
  "post_id" TEXT NOT NULL,
  "blob_id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "mime" TEXT NOT NULL,
  "size" INTEGER NOT NULL,
  "seq" INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS forum_file_post ON forum_file ("post_id", "seq");
