-- Everything the steps of a Run were shown: what they opened, looked up, listed or searched in. It goes on into the next steps, so the words of the Run are held to who may open it; who may see the Run itself does not change.
-- An empty item_id: words that name no thing, or a place without an id of its own.
CREATE TABLE IF NOT EXISTS "runs_looked" (
  "run_id" TEXT NOT NULL,
  "item_type" TEXT NOT NULL,
  "item_id" TEXT NOT NULL,
  PRIMARY KEY ("run_id", "item_type", "item_id")
);
