// Secrets and rights: the Space voice key is sent once and never drawn, and only an owner or admin sees or changes it.
import test from "node:test";
import assert from "node:assert/strict";
import { block, HOSTILE, MEMBER, OWNER } from "./block-fake.ts";
import { partVoiceKey } from "./voice-key.ts";

const KEY = "sk-test-0123456789";
const NONE = { set: false, on: false };
const SET = { set: true, on: true, provider: "deepgram", setBy: "usr_1", checkedAt: 0, state: "ok", keyed: ["deepgram"] };
const answers = (me: unknown, row: unknown, more: Record<string, unknown> = {}) => ({
  "settings.whoami": me, "settings.voice-space": row, "settings.people": { principals: [{ id: "usr_1", name: HOSTILE }] }, ...more,
});

test("a member and a developer see nothing of the key", async () => {
  for (const me of [MEMBER, { roles: ["Developer"] }]) {
    const b = await block(partVoiceKey, answers(me, SET));
    assert.equal(b.html(), "");
    assert.equal(b.all.length, 0);
  }
});

test("the typed key is sent once and is gone from the screen and the block", async () => {
  const b = await block(partVoiceKey, answers(OWNER, NONE));
  b.type("key", KEY);
  assert.ok(!b.html().includes(KEY));
  await b.press("save");
  assert.deepEqual(b.sent("settings.voice-space-connect"), [{ provider: "deepgram", fields: [{ key: "api_key", value: KEY, secret: true }], idempotencyKey: "n1" }]);
  assert.ok(!b.html().includes(KEY));
  await b.press("save");
  assert.equal(b.sent("settings.voice-space-connect").length, 1);
});

test("turning off sends that, and removing takes a second press", async () => {
  const b = await block(partVoiceKey, answers(OWNER, SET));
  await b.press("on");
  assert.deepEqual(b.sent("settings.voice-space-configure"), [{ on: false }]);
  await b.press("remove");
  assert.equal(b.sent("settings.voice-space-remove").length, 0);
  await b.press("yes");
  assert.equal(b.sent("settings.voice-space-remove").length, 1);
});

test("a hostile name and a hostile refusal are drawn as text", async () => {
  const b = await block(partVoiceKey, answers(OWNER, SET, {
    "settings.voice-space-check": Object.assign(new Error("no"), { code: "provider.auth_failed", sentence: HOSTILE }),
  }));
  assert.ok(b.html().includes("&lt;b onmouseover"));
  await b.press("check");
  assert.ok(!b.html().includes("<b onmouseover"));
});
