-- An import an agent started holds the file as agents may read it (Redaction for AI). One a person started holds the whole file, so no agent may work with it.
ALTER TABLE "import_session" ADD COLUMN "byAgent" INTEGER NOT NULL DEFAULT 0;
