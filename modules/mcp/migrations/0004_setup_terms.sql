-- The terms of a setup grant (door review N-B, 18 Dec). The grant in mcp_setup_grants says that an outside agent acts for its person including setup; this says who gave it and until when.
-- No row here means no terms, and a grant with no terms does not apply (a grant from before this file lapses until its person gives it again). A grant ends at expires_at, 24 hours after it was given or
-- last renewed; only its giver renews it. mcp_setup_log is one row for each authority act that ran under the grant, with the giver named, kept for what the giver reads when they catch up.
CREATE TABLE IF NOT EXISTS mcp_setup_terms (
  agent_id TEXT PRIMARY KEY,
  giver TEXT NOT NULL,
  given_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  renewed_at INTEGER
);
CREATE TABLE IF NOT EXISTS mcp_setup_log (
  id TEXT PRIMARY KEY,
  agent_id TEXT NOT NULL,
  giver TEXT NOT NULL,
  cap TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS mcp_setup_log__giver ON mcp_setup_log (giver, at);
