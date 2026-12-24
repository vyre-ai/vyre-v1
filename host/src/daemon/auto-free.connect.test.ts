// In Auto the connect card comes at once for an app on Vyre's list and for one a person added. One an agent added or changed keeps its question.
import test from "node:test";
import assert from "node:assert/strict";
import { freeInAuto } from "./auto-free.ts";

const seed = {
  principal: { kind: "agent", id: "agt_dex" },
  actingFor: "usr_asker",
  thread: "thr_1",
  chatMode: "auto",
} as never;
const free = (app: Record<string, unknown> | undefined) =>
  freeInAuto("vault.connect", { service: "Crm app" }, seed, async () => ({ found: app !== undefined, connector: app }));

test("the card is free only when the address is Vyre's or a person's", async () => {
  assert.equal(await free({ builtin: true }), true);
  assert.equal(await free({ builtin: false, addedBy: "usr_olivia" }), true);
  assert.equal(await free({ builtin: false, addedBy: "agt_scout" }), false);
  assert.equal(await free({ builtin: false, addedBy: "system" }), false);
  // a built-in one with a choice whose option an agent published is not free either
  assert.equal(await free({ builtin: true, addedBy: "agt_scout" }), false);
  assert.equal(await free(undefined), false);
  assert.equal(await freeInAuto("vault.connect", { service: "Crm app" }, seed), false, "nothing to read with: it asks");
});
