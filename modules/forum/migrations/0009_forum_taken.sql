-- When the person took an agent post back; empty while it is there.
ALTER TABLE forum_post ADD COLUMN taken_at INTEGER;
CREATE INDEX IF NOT EXISTS forum_post_taken ON forum_post ("taken_at", "id") WHERE taken_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS forum_post_parent ON forum_post ("parent_id", "id");
