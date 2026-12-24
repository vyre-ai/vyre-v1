-- agents: who picked the agent's chat key and its own-work account (lib/account-pick.ts). Empty: nobody did, so a person's own paid key there asks its owner first.
ALTER TABLE agents_agent ADD COLUMN accountPick TEXT;
ALTER TABLE agents_agent ADD COLUMN workPick TEXT;
