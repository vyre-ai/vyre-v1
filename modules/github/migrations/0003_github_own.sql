-- github, the GitHub sign-in a person's own computer already has: the person looked at the account and said yes. Only its name is kept, never a token.
CREATE TABLE IF NOT EXISTS github_own (
  "person" TEXT PRIMARY KEY,
  "login" TEXT NOT NULL,
  "at" INTEGER NOT NULL
)
