// The door rig itself: a person and an agent acting for a person go through the real pipeline, a repeat runs once, a restart keeps the ledger.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestClock } from "../../kernel/src/clock/index.ts";
import { agentSeed, AGENT, cap, createDoor, grant, MEMBER, OWNER, people, personSeed } from "../src/sim/door.ts";

test("the rig: an allowed call commits with its audit row, a repeat with the same key runs once, and a restart keeps both", async () => {
  const clock = createTestClock();
  let runs = 0;
  const snap = people();
  grant(snap, "g1", MEMBER, "space", "spc_sim", "use");
  const door = createDoor({ clock, snap, caps: [cap("t.write", { emits: ["t.done"] as never, audit: "always" })], handlers: { "t.write": (ctx) => (runs++, ctx.emit("t.done" as never, "thing/1", {}), { ok: true }) } });
  const a = await door.invoke("t.write", { idempotencyKey: "k" }, personSeed(MEMBER));
  const b = await door.invoke("t.write", { idempotencyKey: "k" }, personSeed(MEMBER));
  assert.equal(a.status, "ok");
  assert.equal(b.status, "ok");
  assert.equal(runs, 1);
  assert.equal(door.commits.length, 1);
  assert.equal(door.commits[0]?.audit?.class, "allow");
  const back = door.restart();
  await back.invoke("t.write", { idempotencyKey: "k" }, personSeed(MEMBER));
  assert.equal(runs, 1, "the repeat store outlives a restart");
  assert.equal(back.commits.length, 1, "so does the ledger");
});

test("the rig: no grant, no call; an agent acts only for a person who has the reach", async () => {
  const clock = createTestClock();
  const snap = people();
  grant(snap, "g_agent", AGENT, "space", "spc_sim", "use");
  grant(snap, "g_owner", OWNER, "space", "spc_sim", "use");
  const door = createDoor({ clock, snap, caps: [cap("t.read", { effects: "read", idempotency: "natural" })], handlers: { "t.read": () => ({ ok: true }) } });
  await assert.rejects(door.invoke("t.read", {}, personSeed(MEMBER)));
  const viaOwner = await door.invoke("t.read", {}, agentSeed(OWNER));
  assert.equal(viaOwner.status, "ok");
  await assert.rejects(door.invoke("t.read", {}, agentSeed(MEMBER)), "an agent asked by Sam has no more than Sam");
});
