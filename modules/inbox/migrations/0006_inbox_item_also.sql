-- The other mailboxes the same mail landed in, as a JSON list. Somebody who may open any one of them may open the item.
ALTER TABLE inbox_item ADD COLUMN "alsoIn" TEXT;
