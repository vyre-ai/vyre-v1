-- What the agent wrote before the person first changed it, kept until the send: the difference to what went out is what the agent learns from. Cleared once it has.
ALTER TABLE "gate_holds" ADD COLUMN "first_words" TEXT;
