-- The Chief of Staff's daily look, one row per person: off until they turn it on (onAt), and which day it last ran. Its ideas and what the person says it missed are theirs alone.
CREATE TABLE agents_look (personId TEXT PRIMARY KEY, zone TEXT NOT NULL, onAt INTEGER, ranDay TEXT, tryDay TEXT, tries INTEGER NOT NULL DEFAULT 0, hidden INTEGER NOT NULL DEFAULT 0);
CREATE TABLE agents_idea (id TEXT PRIMARY KEY, personId TEXT NOT NULL, day TEXT NOT NULL, text TEXT NOT NULL, why TEXT NOT NULL, url TEXT, mark TEXT, createdAt INTEGER NOT NULL);
CREATE INDEX agents_idea_day ON agents_idea (personId, day);
CREATE TABLE agents_missed (id TEXT PRIMARY KEY, personId TEXT NOT NULL, text TEXT NOT NULL, createdAt INTEGER NOT NULL);
