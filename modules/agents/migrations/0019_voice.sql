-- agents: the voice a person chose for an agent, set like its face. Empty: the agent takes a voice no other agent has (lib/speech.ts voicesFor).
ALTER TABLE agents_agent ADD COLUMN voice TEXT;
