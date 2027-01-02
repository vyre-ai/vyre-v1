-- 731: the Space s "Internet address". One row while it is set; no row means agent computers go out as they are. The login is a Vault item; only its id and handle are kept here.
CREATE TABLE IF NOT EXISTS computers_internet (
  id TEXT PRIMARY KEY,
  scheme TEXT NOT NULL CHECK (scheme IN ('http', 'socks5')),
  host TEXT NOT NULL,
  port INTEGER NOT NULL,
  has_login INTEGER NOT NULL,
  item_id TEXT NOT NULL,
  handle TEXT NOT NULL,
  value_sha TEXT NOT NULL,
  set_by TEXT NOT NULL,
  set_at INTEGER NOT NULL
);
