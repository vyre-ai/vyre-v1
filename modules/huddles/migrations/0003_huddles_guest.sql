-- huddles: the link a guest holds. Only a hash of the token is kept (the token is the guest's whole credential and is never stored or logged), when it stops working, and how many times the guest was
-- brought, so a second bring is a new link and the old one stops. Comments carry no semicolons.
ALTER TABLE "huddles_party" ADD COLUMN "tokenHash" TEXT;
ALTER TABLE "huddles_party" ADD COLUMN "tokenUntil" INTEGER;
ALTER TABLE "huddles_party" ADD COLUMN "serial" INTEGER NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS "huddles_party__token" ON "huddles_party" ("tokenHash");
