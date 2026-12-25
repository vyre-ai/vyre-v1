// The history of an item: only for someone who may change it, read on a press, and it names who and when.
import { showSampleCast } from "../cast.ts";
showSampleCast();
import test from "node:test";
import assert from "node:assert/strict";
import { FakeEl, flush } from "./fakedom.ts";
import { mount } from "./index.ts";
import { createSampleData } from "./sample.ts";
import type { SurfaceCtx } from "../surface.ts";

const HOUR = 3_600_000;
async function rig(change: boolean, past: unknown[] | Error = []) {
  const base = createSampleData();
  const read: string[] = [];
  const data: SurfaceCtx["data"] = {
    ...base,
    get: async (q, i) => {
      if (q === "vault.item") return { may: { reveal: false, change, delete: false }, fields: [] };
      if (q === "vault.history") {
        read.push(q);
        if (past instanceof Error) throw past;
        return past;
      }
      return base.get(q, i);
    },
  };
  const el = new FakeEl();
  const ctx: SurfaceCtx = {
    view: "vault",
    theme: "light",
    now: () => 10 * HOUR,
    later: () => () => {},
    start: [],
    data,
    onAction: () => {},
    onOpen: () => {},
  };
  mount(el as unknown as HTMLElement, ctx);
  await flush();
  const press = async (d: Record<string, string>) => {
    el.pressData(d);
    await flush();
  };
  await press({ a: "toggle", id: "stripe" });
  return { el, read, press };
}

test("someone who may only use it is offered no history", async () => {
  const r = await rig(false);
  assert.ok(!r.el.has("history"));
});

test("History is read on a press and says who did what, newest first", async () => {
  const r = await rig(true, [
    { at: 7 * HOUR, by: "priya", action: "created" },
    { at: 9 * HOUR, by: "rook", action: "used" },
  ]);
  assert.equal(r.read.length, 0, "nothing is read until asked");
  await r.press({ a: "history", id: "stripe" });
  assert.match(r.el.text, /Rook used it · 1 h ago Priya Nair added it · 3 h ago/);
});

test("a history that does not load says so", async () => {
  const r = await rig(true, new Error("down"));
  await r.press({ a: "history", id: "stripe" });
  assert.match(r.el.text, /The history did not load\./);
});
