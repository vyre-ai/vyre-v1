-- notifications: the notice that a stranger's task had closed used to put the stranger's label on the person who was told, so every chat that looked them up asked for a yes (host/src/seams/text-source.ts).
-- Taken off only where that is what happened: the server wrote the label itself, in no chat, within a second after it cleared a notice of that person. Any other label on a person stays.
-- Statements are split on semicolons and comment lines are dropped, so comments carry no semicolons.
DELETE FROM "gate_text_source" WHERE "id" LIKE 'usr\_%' ESCAPE '\' AND "thread_id" IS NULL AND EXISTS (
  SELECT 1 FROM "notifications_items" n WHERE n."person" = "gate_text_source"."id" AND n."seen_at" BETWEEN "gate_text_source"."at" - 1000 AND "gate_text_source"."at"
);
