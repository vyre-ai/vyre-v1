-- How far in the event log a wait has read. It reads on from there, so a restart loses nothing and nothing from before the wait counts.
ALTER TABLE "runs_waits" ADD COLUMN "event_cursor" INTEGER;
-- The chat an agent was in when it began to wait. The wait itself may be filed under another chat (the one of the work it waits for); the agent starts again in its own.
ALTER TABLE "runs_waits" ADD COLUMN "wake_thread" TEXT;
