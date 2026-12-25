// A key an agent asked for: the engine tells the agent in the asker's own words only when the asker was the one who answered.
import test from "node:test";
import assert from "node:assert/strict";
import { consumers, hostSeams } from "../impl.ts";

const run = (consumers["engine.key_request_answered"] as { run: (c: unknown, e: unknown) => Promise<string[]> }).run;

test("when another admin answered, nothing is posted under the asker's name", async () => {
  const said: [unknown, unknown][] = [];
  const host = { ours: () => false, call: (cap: string, _input: unknown, as: unknown) => (said.push([cap, as]), Promise.resolve({})) };
  hostSeams.setEngineHost(host as never);
  const event = (actor: string) => ({ name: "vault.request_fulfilled", actor, payload: { requestId: "vrq_1", name: "Fathom_key", threadId: "thr_1", agentId: "agt_1", asker: "usr_asker" } });
  try {
    assert.deepEqual(await run({ db: {} }, event("usr_other")), []);
    assert.deepEqual(said, []);
    assert.deepEqual(await run({ db: {} }, event("usr_asker")), ["vrq_1"]);
    assert.deepEqual(said, [["chat.post", "usr_asker"]]);
  } finally {
    hostSeams.setEngineHost(null);
  }
});
