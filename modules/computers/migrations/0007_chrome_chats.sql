-- The chats each agent has worked in (chrome-jobs.ts): the tabs it opened in a person's Chrome are due only when every one of them is closed, and a restart of the server must not forget one that is still open.
CREATE TABLE IF NOT EXISTS computers_chrome_chats (
  agent_id TEXT NOT NULL,
  thread_id TEXT NOT NULL,
  closed INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (agent_id, thread_id)
);
