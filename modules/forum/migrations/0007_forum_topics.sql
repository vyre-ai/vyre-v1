-- forum: topics. A post in one keeps a place the old rule already reads: everyone, or for a closed topic only its writer, so a read that forgets topics shows less, never more.
ALTER TABLE forum_post ADD COLUMN "topic_id" TEXT;
CREATE TABLE IF NOT EXISTS forum_topic ("id" TEXT PRIMARY KEY, "name" TEXT NOT NULL, "name_key" TEXT NOT NULL, "audience" TEXT NOT NULL CHECK ("audience" IN ('everyone', 'people', 'me')), "person" TEXT NOT NULL, "by_id" TEXT NOT NULL, "created_at" INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS forum_topic_name ON forum_topic ("name_key");
CREATE TABLE IF NOT EXISTS forum_topic_person ("topic_id" TEXT NOT NULL, "person" TEXT NOT NULL, PRIMARY KEY ("topic_id", "person"));
CREATE TABLE IF NOT EXISTS forum_follow ("person" TEXT NOT NULL, "ref" TEXT NOT NULL, "state" TEXT NOT NULL CHECK ("state" IN ('follow', 'mute')), PRIMARY KEY ("person", "ref"));
