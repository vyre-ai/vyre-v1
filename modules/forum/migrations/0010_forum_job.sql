-- The task a post was made into, and who made it. One job for a post; empty while it is only a post.
ALTER TABLE forum_post ADD COLUMN job_task_id TEXT;
ALTER TABLE forum_post ADD COLUMN job_by TEXT;
