-- vault: which items were told today that their key is about to expire (one notice per item per day), and when the hourly sweep next fires. No value lives here.
CREATE TABLE IF NOT EXISTS vault_expiry_notice (
  "id" TEXT PRIMARY KEY,
  "itemId" TEXT NOT NULL,
  "day" INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS vault_expiry_armed (
  "id" TEXT PRIMARY KEY,
  "at" INTEGER NOT NULL
);
