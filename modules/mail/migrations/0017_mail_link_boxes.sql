-- The mailboxes the Inbox has been told a message landed in: one row each.
CREATE TABLE IF NOT EXISTS mail_link_box (
  "messageId" TEXT NOT NULL,
  "mailboxId" TEXT NOT NULL,
  PRIMARY KEY ("messageId", "mailboxId")
);
