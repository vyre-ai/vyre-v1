// Show, Copy, Change and Delete on an item: offered only when the server says the caller may, and no value is on the page before Show.
import { showSampleCast } from "../cast.ts";
showSampleCast();
import test from "node:test";
import assert from "node:assert/strict";
import { FakeEl, flush } from "./fakedom.ts";
import { mount } from "./index.ts";
import { createSampleData } from "./sample.ts";
import type { SurfaceCtx } from "../surface.ts";

const SECRET = "hunter2-" + "Q".repeat(12);
type May = { reveal: boolean; change: boolean; delete: boolean };
async function rig(may: May) {
  const base = createSampleData();
  const acts: { a: string; input: Record<string, unknown> }[] = [],
    copied: string[] = [],
    timers: { ms: number; fn: () => void }[] = [];
  const data: SurfaceCtx["data"] = {
    ...base,
    get: async (q, i) => (q === "vault.item" ? { may, fields: [{ key: "password", secret: true }] } : base.get(q, i)),
    act: async (a, input) => {
      acts.push({ a, input: input as Record<string, unknown> });
      return a === "vault.reveal"
        ? { ok: true, value: SECRET }
        : ["vault.change", "vault.delete", "vault.restore"].includes(a)
          ? { ok: true }
          : base.act(a, input);
    },
  };
  const el = new FakeEl();
  const ctx: SurfaceCtx = {
    view: "vault",
    theme: "light",
    now: () => 0,
    later: (ms, fn) => {
      const t = { ms, fn };
      timers.push(t);
      return () => {
        timers.splice(timers.indexOf(t), 1);
      };
    },
    start: [],
    data,
    copy: async (t) => {
      copied.push(await t);
    },
    onAction: () => {},
    onOpen: () => {},
  };
  const s = mount(el as unknown as HTMLElement, ctx);
  await flush();
  const press = async (d: Record<string, string>) => {
    el.pressData(d);
    await flush();
  };
  await press({ a: "toggle", id: "stripe" });
  return { el, s, acts, copied, timers, press };
}
const ALL: May = { reveal: true, change: true, delete: true };

test("someone who may only use it gets no Show, Copy, Change or Delete", async () => {
  const r = await rig({ reveal: false, change: false, delete: false });
  for (const a of ["show", "copy", "change", "delask"]) assert.ok(!r.el.has(a), a);
  assert.match(r.el.text, /Kept in the Vault\. It is never shown\./);
  assert.ok(!r.acts.some((x) => x.a === "vault.reveal"));
});

test("no value is on the page before Show; Show asks the server, and the value hides after a minute", async () => {
  const r = await rig(ALL);
  assert.ok(r.el.has("show"));
  assert.ok(!r.el.innerHTML.includes(SECRET));
  assert.ok(!r.acts.some((x) => x.a === "vault.reveal"), "nothing is read until Show");
  await r.press({ a: "show", id: "stripe", k: "password" });
  assert.deepEqual(r.acts.at(-1), { a: "vault.reveal", input: { id: "stripe", field: "password", why: "shown" } });
  assert.ok(r.el.innerHTML.includes(SECRET));
  const t = r.timers.find((x) => x.ms === 60_000);
  assert.ok(t, "a one minute timer");
  t.fn();
  await flush();
  assert.ok(!r.el.innerHTML.includes(SECRET));
});

test("closing the item drops the value; opening it again shows none", async () => {
  const r = await rig(ALL);
  await r.press({ a: "show", id: "stripe", k: "password" });
  await r.press({ a: "toggle", id: "stripe" });
  await r.press({ a: "toggle", id: "stripe" });
  assert.ok(!r.el.innerHTML.includes(SECRET));
});

test("every copy asks the server again, so each is written to the history, and copying never draws the value", async () => {
  const r = await rig(ALL);
  await r.press({ a: "copy", id: "stripe", k: "password" });
  await r.press({ a: "copy", id: "stripe", k: "password" });
  assert.equal(r.acts.filter((x) => x.a === "vault.reveal" && x.input["why"] === "copied").length, 2);
  assert.deepEqual(r.copied, [SECRET, SECRET]);
  assert.ok(!r.el.innerHTML.includes(SECRET));
});

test("Delete asks first and can be undone", async () => {
  const r = await rig(ALL);
  await r.press({ a: "delask", id: "stripe" });
  assert.ok(!r.acts.some((x) => x.a === "vault.delete"), "asking deletes nothing");
  assert.match(r.el.text, /Delete Stripe key\?/);
  await r.press({ a: "delyes", id: "stripe" });
  assert.equal(r.acts.filter((x) => x.a === "vault.delete").length, 1);
  assert.ok(r.el.has("undo", "stripe"));
  await r.press({ a: "undo", id: "stripe" });
  assert.equal(r.acts.filter((x) => x.a === "vault.restore").length, 1);
});
