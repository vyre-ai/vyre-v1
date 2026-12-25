-- What an agent had read when it wrote the reason on an ask. Whoever may not open one of these does not get the reason. Empty: a person wrote it, or the ask is older than this.
ALTER TABLE "access_requests" ADD COLUMN "note_from" TEXT;
