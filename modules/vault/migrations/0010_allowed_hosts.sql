-- vault: where a key may be sent. One row per item that names hosts (exact names, or `*.example.com`). A sandboxed process is given a placeholder in place of the key, and the sandbox's egress proxy puts the
-- key in only for a request to one of these hosts (sandbox/src/egress-secrets.ts). An item with no row has no allowed hosts: it still fills where it always has (a request header made by the host),
-- and a sandbox cannot use it. No value lives here.
CREATE TABLE IF NOT EXISTS vault_item_hosts (
  "itemId" TEXT PRIMARY KEY,
  "hosts" TEXT NOT NULL
);
