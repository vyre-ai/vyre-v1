-- Asked by record: did a form or a booking bring this record in (kernel law 6, host/src/seams/text-source.ts).
CREATE INDEX IF NOT EXISTS "forms_submission_record" ON "forms_submission" ("record_id");
CREATE INDEX IF NOT EXISTS "forms_booking_record" ON "forms_booking" ("record_id");
