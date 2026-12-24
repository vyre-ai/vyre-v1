-- The number typed to allow an app (24 Dec). A request remembers who sent it (the address), so one sender's requests are limited without shutting out the others. A person who types wrong numbers
-- is held for a while; the count is kept here so a restart does not clear it.
ALTER TABLE mcp_oauth_requests ADD COLUMN source TEXT;
CREATE TABLE IF NOT EXISTS mcp_oauth_tries (
  person TEXT PRIMARY KEY,
  wrong INTEGER NOT NULL,
  since INTEGER NOT NULL
);
