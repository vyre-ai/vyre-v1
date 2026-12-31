-- A key a person named to an agent in a chat (lib/named-keys.ts).
CREATE TABLE IF NOT EXISTS engine_named_key (thread TEXT NOT NULL, agent TEXT NOT NULL, person TEXT NOT NULL, item TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (thread, agent, person, item));
