-- Who wrote each step of an exported Automation (authors.ts), so bringing it in does not make an agent's step the person's. A row without it was exported before that was kept.
ALTER TABLE "automations_packages" ADD COLUMN "authors" TEXT;
