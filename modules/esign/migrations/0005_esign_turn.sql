-- esign: the next signer is mailed when it is their turn (handlers/turn.ts). mail_hash is the SHA-256 of the link that went out by that mail; the link the sender copied keeps its own (token_hash).
-- mailbox_id is the mailbox the first mails left from, agreed_sha256 what the sender agreed to when they sent it. turn_hash is the SHA-256 of the one-time pass for the turn that has come, turn_at when it came.
-- An envelope sent before this has no mailbox kept: its sender is told whose turn it is and nobody is mailed.

ALTER TABLE esign_vsigner ADD COLUMN mail_hash TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS esign_vsigner__mail ON esign_vsigner (mail_hash);
ALTER TABLE esign_envelope ADD COLUMN mailbox_id TEXT;
ALTER TABLE esign_envelope ADD COLUMN agreed_sha256 TEXT;
ALTER TABLE esign_envelope ADD COLUMN turn_hash TEXT;
ALTER TABLE esign_envelope ADD COLUMN turn_at INTEGER;
