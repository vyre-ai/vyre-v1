-- Chief of Staff is a mark on one of a person's private assistants (chiefAt set). Privacy stays with kind = 'assistant' and never loosens; only the mark moves. chiefMoves counts how often an agent
-- lost it, so the server can give the powers back under a new event. Every Assistant made before this is its person's Chief of Staff.
ALTER TABLE agents_agent ADD COLUMN chiefAt INTEGER;
ALTER TABLE agents_agent ADD COLUMN chiefMoves INTEGER;
UPDATE agents_agent SET chiefAt = 0 WHERE kind = 'assistant';
