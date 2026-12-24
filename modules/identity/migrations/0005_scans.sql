-- identity: letting a phone in by a scan (identity.scan_start and the calls after it). One row per picture shown. The secret in the picture and the phone's own value are kept only as hashes.
CREATE TABLE IF NOT EXISTS "identity_scans" (
  "id" TEXT PRIMARY KEY,
  "secret_hash" TEXT NOT NULL,
  "person_id" TEXT NOT NULL,
  "session_id" TEXT NOT NULL,
  "device_id" TEXT NOT NULL,
  "state" TEXT NOT NULL,
  "reason" TEXT,
  "challenge" TEXT,
  "number" TEXT,
  "phone_name" TEXT,
  "phone_device_id" TEXT,
  "expires_at" INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS identity_scans_secret ON identity_scans (secret_hash);
CREATE INDEX IF NOT EXISTS identity_scans_session ON identity_scans (session_id);
-- Which sign-in made a pair code, so the code ends with it.
CREATE TABLE IF NOT EXISTS "identity_code_makers" (
  "code_hash" TEXT PRIMARY KEY,
  "session_id" TEXT NOT NULL,
  "device_id" TEXT NOT NULL
);
