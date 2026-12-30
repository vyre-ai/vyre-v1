-- whose own message gave a link; null for one a page or a file gave. A yes for a goal lets an owner's own link go (handlers/goal-send.ts).
ALTER TABLE "gate_links" ADD COLUMN "wrote_by" TEXT;
