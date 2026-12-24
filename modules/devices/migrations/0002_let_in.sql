-- Which device let this one in, by a scan or a code. Removing a device can then take along what came in through it.
CREATE TABLE IF NOT EXISTS "devices_let_in" (
  "device_id" TEXT PRIMARY KEY,
  "by_device_id" TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS "devices_let_in_by" ON "devices_let_in" ("by_device_id");
