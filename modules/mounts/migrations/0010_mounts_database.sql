-- A connected database, shown in Files as a drive. address is the connection address sealed with the Space key; it was read from the Vault item once, when an admin connected it.
-- What is in the database is never copied here: every read asks the database.
CREATE TABLE IF NOT EXISTS mounts_database (
  id TEXT PRIMARY KEY,
  folder_id TEXT NOT NULL,
  name TEXT NOT NULL,
  vault_item TEXT NOT NULL,
  address TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  deleted_at INTEGER
);
