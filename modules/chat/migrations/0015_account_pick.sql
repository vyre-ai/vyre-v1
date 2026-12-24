-- chat: who picked the chat's AI account for this agent (lib/account-pick.ts). Empty: nobody did, so a person's own paid key there asks its owner first.
ALTER TABLE chat_thread_agent ADD COLUMN accountPick TEXT;
