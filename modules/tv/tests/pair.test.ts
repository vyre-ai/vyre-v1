// The code on the screen: a TV shows it, an admin types it, and from then on the TV may look until somebody presses Stop.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ADMIN, BO, HOST, harness } from "../fixtures/harness.ts";

const T0 = Date.parse("2026-12-22T05:00:00Z");
const MINUTE = 60_000;

test("a code from a TV, typed by an admin, turns that TV on until Stop", async () => {
  const h = harness();
  const { code, secret } = await h.call("tv.code", {}, HOST);
  assert.match(code, /^[A-HJ-NP-Z]{4}$/);
  assert.equal((await h.call("tv.screen", { secret }, HOST)).state, "waiting");
  const { id } = await h.call("tv.pair", { code: ` ${code.toLowerCase()} ` });
  const on = await h.call("tv.screen", { secret }, HOST);
  assert.deepEqual([on.state, on.by], ["on", ADMIN.id]);
  assert.deepEqual((await h.call("tv.screens", {})).screens, [{ id, since: T0 }]);
  await h.call("tv.stop", { id });
  assert.equal((await h.call("tv.screen", { secret }, HOST)).state, "off");
  assert.deepEqual((await h.call("tv.screens", {})).screens, []);
});

test("a code works once, and for five minutes", async () => {
  const h = harness();
  const first = await h.call("tv.code", {}, HOST);
  await h.call("tv.pair", { code: first.code });
  await assert.rejects(h.call("tv.pair", { code: first.code }), /not on any TV/);
  const late = await h.call("tv.code", {}, HOST);
  h.advance(5 * MINUTE + 1);
  await assert.rejects(h.call("tv.pair", { code: late.code }), /not on any TV/);
  assert.equal((await h.call("tv.screen", { secret: late.secret }, HOST)).state, "off");
  // the TV that was let in stays in
  assert.equal((await h.call("tv.screen", { secret: first.secret }, HOST)).state, "on");
});

test("only an admin's own press lets a TV in or stops it, and only the host asks for a TV", async () => {
  const h = harness();
  const { code, secret } = await h.call("tv.code", {}, HOST);
  for (const who of [BO, { id: ADMIN.id, origin: "mcp" }, { id: "agt_vy", kind: "agent" as const, actingFor: ADMIN.id }]) {
    await assert.rejects(h.call("tv.pair", { code }, who), /Only an admin/);
    await assert.rejects(h.call("tv.stop", { id: "tvp_x" }, who), /Only an admin/);
  }
  await assert.rejects(h.call("tv.screens", {}, BO), /Only an admin/);
  for (const who of [ADMIN, BO]) {
    await assert.rejects(h.call("tv.code", {}, who), /for the TV itself/);
    await assert.rejects(h.call("tv.screen", { secret }, who), /for the TV itself/);
  }
  assert.equal((await h.call("tv.screen", { secret }, HOST)).state, "waiting");
});

test("neither the code nor the TV's key is kept as written, and a wrong key is off", async () => {
  const h = harness();
  const { code, secret } = await h.call("tv.code", {}, HOST);
  const kept = JSON.stringify(h.rows("SELECT * FROM tv_screen"));
  assert.ok(!kept.includes(code) && !kept.includes(secret));
  assert.equal((await h.call("tv.screen", { secret: `${secret}x` }, HOST)).state, "off");
});

test("strangers flooding for codes do not keep a new TV out, and the list does not grow", async () => {
  const h = harness();
  const flood = async (): Promise<void> => {
    for (let i = 0; i < 30; i++) {
      h.advance(1);
      await h.call("tv.code", { from: `stranger${i % 3}` }, HOST);
    }
  };
  await flood();
  h.advance(1);
  const tv = await h.call("tv.code", { from: "office" }, HOST);
  await flood();
  assert.equal((await h.call("tv.screen", { secret: tv.secret }, HOST)).state, "waiting");
  assert.equal(h.rows("SELECT * FROM tv_screen").length, 30);
  h.advance(5 * MINUTE + 1);
  await h.call("tv.code", {}, HOST);
  assert.equal(h.rows("SELECT * FROM tv_screen").length, 1);
});

test("a TV goes dark when the admin who let it in stops being one", async () => {
  const h = harness();
  const { code, secret } = await h.call("tv.code", {}, HOST);
  await h.call("tv.pair", { code });
  h.demoteAdmin();
  assert.deepEqual(await h.call("tv.screen", { secret }, HOST), { state: "off" });
});

test("one customer with many blocks of addresses can not push a waiting TV off the list", async () => {
  const h = harness();
  const range = "a".repeat(32);
  h.advance(1);
  const tv = await h.call("tv.code", { from: "b".repeat(64) }, HOST);
  for (let i = 0; i < 40; i++) {
    h.advance(1);
    await h.call("tv.code", { from: range + String(i).padStart(32, "0") }, HOST);
  }
  assert.equal((await h.call("tv.screen", { secret: tv.secret }, HOST)).state, "waiting");
});
