-- Who filled in what a Run was started with, when that was an agent: the agent, the person it works for and the chat. Its steps then send by that agent's own rules.
ALTER TABLE automations_runs ADD COLUMN chosen_by TEXT;
