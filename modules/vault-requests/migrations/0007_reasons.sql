-- The reason given with each ask, as a JSON object: the chat it was given in, or the admin who was asked with it, to the reason. A request is asked again in other chats, and a reason from one chat may be
-- closed to the people of the next one. Empty until a request is asked a second time; "reason" stays the first one.
ALTER TABLE "vault_requests_requests" ADD COLUMN "reasons_json" TEXT;
