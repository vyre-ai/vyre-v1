-- An agent that was shared with people by name and lost its person, until somebody has it. "state": ask (the Space's owner chooses), sure (the owner is asked once more before it is deleted), offer (who they chose is asked), rest (the owner closed the question), move and delete (the server does it).
CREATE TABLE IF NOT EXISTS "agents_left_behind" (
  "agentId" TEXT PRIMARY KEY,
  "fromId" TEXT NOT NULL,
  "state" TEXT NOT NULL,
  "askId" TEXT NOT NULL,
  "askedId" TEXT,
  "toId" TEXT,
  "shownJson" TEXT,
  "taskId" TEXT,
  "saidNo" TEXT
);
