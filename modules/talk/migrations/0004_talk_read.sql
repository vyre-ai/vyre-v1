-- talk: how much one person has had read aloud today, so there is a daily stop even where the Space has set no budget. One row a person; it starts over on a new day.

CREATE TABLE IF NOT EXISTS talk_read (
  "person" TEXT PRIMARY KEY,
  "day" TEXT NOT NULL,
  "characters" INTEGER NOT NULL
);
