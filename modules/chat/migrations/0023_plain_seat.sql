-- A plain Claude or ChatGPT chat: nobody picked an agent. The seat is the person's Assistant, and the engine gives it none of the Assistant's own words, model or keys. 1 = plain.
ALTER TABLE "chat_thread_agent" ADD COLUMN "plain" INTEGER;
