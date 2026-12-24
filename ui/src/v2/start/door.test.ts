// S2: the door reports "in" only from the sign-in's result, and hands over to the app's own screens when the product has no capability to call.
// @reads /ui/src/v2/start/queries.ts
import test from "node:test";
import assert from "node:assert/strict";
import { mount } from "./index.ts";
import { fakeCtx, fakeEl, flush, press, words } from "./test-dom.ts";
import { makeStartLoad } from "./sample.ts";

async function door(act: (a: string, i?: unknown) => Promise<unknown>, tokens = ["out"]) {
  const el = fakeEl();
  const k = fakeCtx({ "start.load": makeStartLoad() }, { view: "door", start: tokens });
  k.ctx.data = { ...k.ctx.data, act: async (a: string, i?: unknown) => { k.acts.push({ a, input: i }); return act(a, i); } };
  mount(el as unknown as HTMLElement, k.ctx);
  await flush();
  return { el, ...k };
}

test("a refused sign-in says the flow's own line and never reports in", async () => {
  const { el, actions } = await door(async () => { throw new Error("That username or password is not right."); });
  press(el, "dpass");
  await flush();
  assert.ok(words(el).includes("That username or password is not right."));
  assert.ok(!(actions as { type: string }[]).some((a) => a.type === "in"));
});

test("a sign-in that is still running reports nothing until it answers", async () => {
  let release!: () => void;
  const { el, actions } = await door(() => new Promise<void>((r) => { release = r; }));
  press(el, "dpass");
  await flush();
  assert.ok(!(actions as { type: string }[]).some((a) => a.type === "in"));
  release();
  await flush();
  assert.equal((actions as { type: string; via: string }[]).filter((a) => a.type === "in").length, 1);
});

test("with no capability behind a way, the door asks the shell to open the app's own sign-in", async () => {
  const na = Object.assign(new Error("not available"), { name: "NotAvailableError" });
  const { el, actions, opens } = await door(async () => { throw na; });
  press(el, "dprov");
  await flush();
  assert.deepEqual(opens.at(-1), { kind: "sign-in", id: "GitHub" });
  assert.ok(!(actions as { type: string }[]).some((a) => a.type === "in"));
  assert.ok(!words(el).includes("not available"));
});


test("a new device is approved only when the watch says so, never by itself", async () => {
  const el = fakeEl();
  let push: ((v: unknown) => void) | null = null;
  const k = fakeCtx({ "start.load": makeStartLoad() }, { view: "door", start: ["device"] });
  k.ctx.data = { ...k.ctx.data, watch: (_q: string, _i: unknown, on: (v: unknown) => void) => { push = on; return () => {}; } };
  mount(el as unknown as HTMLElement, k.ctx);
  await flush();
  assert.ok(words(el).includes("Waiting for approval"));
  assert.equal((k.actions as { type: string }[]).filter((a) => a.type === "in").length, 0);
  push!({ approved: true });
  assert.equal((k.actions as { type: string }[]).filter((a) => a.type === "in").length, 1);
});
