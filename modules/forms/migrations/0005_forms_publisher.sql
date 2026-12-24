-- forms: who published a booking page. A booking uses a calendar or a mail address only if this person may use it themselves, asked again at every booking.
-- published_name is the page's name at that moment: it is what the mail and the meeting say, so a later rename by someone who may not publish reaches neither.
ALTER TABLE forms_booking_page ADD COLUMN published_by TEXT;
ALTER TABLE forms_booking_page ADD COLUMN published_name TEXT;
