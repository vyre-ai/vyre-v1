-- An agent that was taken out of a channel and is named again in a thread under it reads that thread from the message that named it. fromSeq is that message. Empty means all of it.
ALTER TABLE "chat_thread_agent" ADD COLUMN "fromSeq" INTEGER;
