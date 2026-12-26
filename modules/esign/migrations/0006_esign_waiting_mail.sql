-- esign: the mail to a signer that has not left yet (handlers/waiting.ts): its id, whom it was sent for and when it leaves. It is taken back when its link stops working.

ALTER TABLE esign_vsigner ADD COLUMN wait_mail TEXT;
ALTER TABLE esign_vsigner ADD COLUMN wait_by TEXT;
ALTER TABLE esign_vsigner ADD COLUMN wait_until INTEGER;
