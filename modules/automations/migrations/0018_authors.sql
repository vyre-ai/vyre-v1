-- Who wrote each step (authors.ts), kept with every version, draft and proposal. A row without it was saved before writers were kept: nobody knows who wrote its steps.
ALTER TABLE "automations_versions" ADD COLUMN "authors" TEXT;
ALTER TABLE "automations_drafts" ADD COLUMN "authors" TEXT;
ALTER TABLE "automations_proposals" ADD COLUMN "authors" TEXT;
