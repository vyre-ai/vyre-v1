-- vault: the day a sign-in the server holds for a person ends (Claude says it at sign-in), so a screen can ask for a new one before then. A date only, never a value.
CREATE TABLE IF NOT EXISTS vault_signin_ends (
  "providerId" TEXT PRIMARY KEY,
  "at" INTEGER NOT NULL
);
