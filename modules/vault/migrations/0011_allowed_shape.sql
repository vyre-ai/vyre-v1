-- vault: where within an allowed host a key may be used. Path prefixes (each starting with "/") and methods, both optional, set by a person only. A sandbox's proxy fills the key only for a request that matches
-- both (sandbox/src/egress-secrets.ts). An item with no row is for any path and any method on its allowed hosts. No value lives here.
CREATE TABLE IF NOT EXISTS vault_item_shape (
  "itemId" TEXT PRIMARY KEY,
  "paths" TEXT NOT NULL,
  "methods" TEXT NOT NULL
);
