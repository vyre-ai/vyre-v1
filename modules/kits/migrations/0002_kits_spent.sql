-- kits: how often an item's step was tried and did not stick. The count goes into the next attempt's repeat key (modules/kits/handlers/install.ts).
CREATE TABLE IF NOT EXISTS kits_spent (
  kit_id TEXT NOT NULL,
  item_key TEXT NOT NULL,
  n INTEGER NOT NULL,
  PRIMARY KEY (kit_id, item_key)
);
