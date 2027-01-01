-- What was coming up when the Chief of Staff last looked today (short fingerprints, no words), and how many looks today: something new wakes another look.
ALTER TABLE agents_look ADD COLUMN seen TEXT;
ALTER TABLE agents_look ADD COLUMN looks INTEGER NOT NULL DEFAULT 0;
