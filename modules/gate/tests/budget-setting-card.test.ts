// An agent's change to the Space's monthly budget is held as authority over money, and the card names the old and the new figure (b3, 17 Dec).
import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "../fixtures/db.ts";
import { as, bot, parkInput } from "../fixtures/seed.ts";
import { holdShort } from "../../../lib/hold-words.ts";

test("the hold of an agent's change to engine.space_budget names the old and the new figure", async () => {
  const h = harness();
  h.callee("settings.get", () => ({ row: { value: 100, default: 100 } }));
  await h.call("gate.park", parkInput({ decisionId: "d_bud", capName: "settings.set_space", input: { key: "engine.space_budget", value: 0 }, act: "authority" }), as(bot));
  const t = h.callsTo("tasks.create")[0]!.input as { title: string; summary: string };
  assert.match(t.title, /change the Space budget from \$100 a month to no limit/);
  assert.match(t.summary, /change the Space budget from \$100 a month to no limit/);
});

test("a reset names the shipped default, and holdShort writes each figure", () => {
  assert.equal(holdShort("settings.reset_space", { key: "engine.space_budget" }, { budget: { from: 250, to: 100 } }), "change the Space budget from $250 a month to $100 a month");
  assert.equal(holdShort("settings.set_space", { key: "engine.space_budget", value: 12.5 }, { budget: { from: 100, to: 12.5 } }), "change the Space budget from $100 a month to $12.50 a month");
  assert.match(holdShort("settings.set_space", { key: "profile.timezone", value: "UTC" }), /Space setting/);
});
