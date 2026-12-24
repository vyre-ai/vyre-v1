-- notifications: a catch-up waiting for a person whose Away ended because they acted (posted, approved), made as them the next time their own app asks (I am Back, or a touch). One row per person; since is when the Away began.
-- Statements are split on semicolons and comment lines are dropped, so comments carry no semicolons.
CREATE TABLE IF NOT EXISTS "notifications_catchup" (
  "person" TEXT PRIMARY KEY,
  "since" INTEGER NOT NULL
);
