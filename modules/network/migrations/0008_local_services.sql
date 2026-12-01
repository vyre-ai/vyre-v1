-- "Services on this server" (rc.48): the endpoints on the server's own computer or network that a Space admin approved for remote MCP servers and the automation HTTP step (lib/local-services.ts).
-- One row per approved endpoint: scheme, host (one of the names that stand for this computer, or a private address the admin typed), port and an optional path prefix. The host daemon reads this table to
-- tell the network guard what is approved; the handlers (network.local_service_add, network.local_service_remove) are the only writers.
CREATE TABLE IF NOT EXISTS network_local_service (
  service_id TEXT PRIMARY KEY,
  address TEXT NOT NULL,
  scheme TEXT NOT NULL,
  host TEXT NOT NULL,
  port INTEGER NOT NULL,
  path_prefix TEXT,
  label TEXT,
  added_by TEXT NOT NULL,
  added_at INTEGER NOT NULL
);
