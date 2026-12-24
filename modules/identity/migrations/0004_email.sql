-- identity: the email address a person was invited at, and whether they proved it is theirs (identity.whoami). One row per person; a person who joined without an email invite has none. verified is 1 only when the person signed in at an identity provider as that address when they joined, never because an invitation was sent to it.
CREATE TABLE IF NOT EXISTS "identity_emails" (
  "person_id" TEXT PRIMARY KEY,
  "email" TEXT NOT NULL,
  "verified" INTEGER NOT NULL DEFAULT 0
);
