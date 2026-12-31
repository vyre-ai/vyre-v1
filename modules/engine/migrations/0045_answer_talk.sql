-- An agent's answer: the number of the message its work began with. It places the answer in a talk (talkPlace), so an answer to an old card never lands in the talk begun after it.
ALTER TABLE engine_messages ADD COLUMN talk_seq INTEGER;
