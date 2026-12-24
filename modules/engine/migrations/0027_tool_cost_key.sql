-- A paid tool's charge may carry the provider's own id for the work (an Apify run id, a Twilio SID, a Resend email id): the same id records once.
-- An ALTER that was already applied says duplicate column and is not a failure. Comments carry no semicolons.
ALTER TABLE engine_tool_cost ADD COLUMN provider_key TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS engine_tool_cost_provider_key ON engine_tool_cost (tool, provider_key) WHERE provider_key IS NOT NULL;
