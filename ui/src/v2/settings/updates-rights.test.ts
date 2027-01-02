// Rights and data: only an owner or admin updates the main computer, each change takes a confirming press, and words from the server are drawn as text.
import test from "node:test";
import assert from "node:assert/strict";
import { block, HOSTILE, MEMBER, OWNER } from "./block-fake.ts";
import { partUpdates } from "./updates.ts";

const TEAM = { space: { kind: "team" } };
const STATUS = { current: "1.0.0", channel: "stable" };
const HISTORY = { updates: [{ from: "0.9.0", to: "1.0.0", at: 5, result: "ok", seconds: 30 }] };
const answers = (me: unknown, more: Record<string, unknown> = {}) => ({
  "settings.whoami": me, "settings.space-owner": TEAM, "settings.update-status": STATUS, "settings.update-history": HISTORY, ...more,
});

test("a member and a developer see no update controls and send nothing", async () => {
  for (const me of [MEMBER, { roles: ["Developer"] }]) {
    const b = await block(partUpdates, answers(me));
    assert.equal(b.html(), "");
    assert.equal(b.all.length, 0);
  }
});

test("an owner checks, then updates only on the second press", async () => {
  const b = await block(partUpdates, answers(OWNER, { "settings.update-check": { available: "1.1.0", supportedApps: [] } }));
  assert.ok(!b.html().includes("upd-review"));
  await b.press("check");
  assert.ok(b.html().includes("upd-review"));
  await b.press("review", "1.1.0");
  assert.equal(b.sent("settings.update-apply").length, 0);
  await b.press("yes");
  assert.deepEqual(b.sent("settings.update-apply"), [{ to: "1.1.0" }]);
});

test("going back and the channel send what was chosen", async () => {
  const b = await block(partUpdates, answers(OWNER));
  await b.press("back", "0.9.0");
  await b.press("yes");
  assert.deepEqual(b.sent("settings.update-back"), [{ to: "0.9.0" }]);
  await b.press("channel", "beta");
  assert.deepEqual(b.sent("settings.update-channel"), [{ channel: "beta" }]);
});

test("nothing the server would refuse is offered: a personal Space, a server updated outside, the machine doing it", async () => {
  const newer = { ...STATUS, available: "1.1.0" };
  const own = await block(partUpdates, answers(OWNER, { "settings.space-owner": { space: { kind: "personal" } }, "settings.update-status": newer }));
  assert.ok(!own.html().includes("upd-review") && !own.html().includes("upd-back"));
  const outside = await block(partUpdates, answers(OWNER, { "settings.update-status": { ...newer, managedElsewhere: true } }));
  assert.ok(!outside.html().includes("upd-check") && !outside.html().includes("upd-review") && !outside.html().includes("upd-back"));
  const machine = await block(partUpdates, answers(OWNER, { "settings.update-status": { ...newer, server: "idle" } }));
  assert.ok(machine.html().includes("upd-review") && !machine.html().includes("upd-back"));
  assert.ok(!machine.html().includes("Nightly"));
});

test("hostile words from the server are escaped, in refusals too", async () => {
  const b = await block(partUpdates, answers(OWNER, {
    "settings.update-status": { ...STATUS, current: HOSTILE },
    "settings.update-history": { updates: [{ from: HOSTILE, to: HOSTILE, at: 1, result: "ok", seconds: 1 }] },
    "settings.update-check": { available: HOSTILE, notes: HOSTILE, supportedApps: [HOSTILE] },
    "settings.update-apply": Object.assign(new Error("no"), { code: "validation.precondition_failed", sentence: HOSTILE }),
  }));
  await b.press("check");
  await b.press("review", HOSTILE);
  await b.press("yes");
  assert.equal(b.sent("settings.update-apply").length, 1);
  assert.ok(b.html().includes("&lt;b onmouseover"));
  assert.ok(!b.html().includes("<b onmouseover"));
});
