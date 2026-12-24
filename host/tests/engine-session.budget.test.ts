// The engine's session host carries the budget door it was given (a booted daemon refuses to start without it: host/src/daemon/step-budget-port.ts withBudgetDoor), and looks a host name up for at most two seconds.
import test from "node:test";
import assert from "node:assert/strict";
import { createEngineSessionHost } from "../src/seams/engine-session.ts";

const base = { invoke: (async () => ({ status: "ok", output: {} })) as never, vault: {} as never, space: "spc_test" };

test("the session host hands on the budget door it was given, and has none when it was given none", () => {
  const door = { reserve: async () => ({ ok: false as const, hit: null }), line: () => "no" };
  assert.equal(createEngineSessionHost({ ...base, stepBudget: door }).stepBudget, door);
  assert.equal(createEngineSessionHost(base).stepBudget, undefined);
});

test("a host name is looked up for at most the limit: a lookup that hangs fails, one that answers returns its addresses", async () => {
  const hang = createEngineSessionHost({ ...base, lookup: () => new Promise<string[]>(() => {}), lookupMs: 20 });
  await assert.rejects(() => hang.resolveHost!("ollama.lan"), /took too long/);
  const fast = createEngineSessionHost({ ...base, lookup: async () => ["192.168.1.9"], lookupMs: 20 });
  assert.deepEqual(await fast.resolveHost!("ollama.lan"), ["192.168.1.9"]);
  assert.deepEqual(await fast.resolveHost!("ollama.lan"), ["192.168.1.9"], "and answering first leaves nothing waiting");
});
