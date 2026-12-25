// A key somebody asked for waits at the top of the Vault: it says who and why, takes the value, and the value is never put into the page.
import { showSampleCast } from "../cast.ts";
showSampleCast();
import test from "node:test";
import assert from "node:assert/strict";
import { FakeEl, flush } from "./fakedom.ts";
import { mount } from "./index.ts";
import { createSampleData } from "./sample.ts";
import type { SurfaceCtx } from "../surface.ts";

const SECRET = "sk-" + "Z".repeat(20);
const ASK = {
  id: "vrq_1",
  name: "Lawmatics key",
  fields: ["api_key"],
  reason: "To read the new <b>leads</b>.",
  by: "rook",
};
async function rig(answer: { ok: boolean; msg?: string } = { ok: true }) {
  const base = createSampleData();
  const acts: { a: string; input: Record<string, unknown> }[] = [];
  let waiting = [ASK];
  const data: SurfaceCtx["data"] = {
    ...base,
    get: async (q, i) => (q === "vault.asks" ? waiting : base.get(q, i)),
    act: async (a, input) => {
      if (!a.startsWith("vault.ask.")) return base.act(a, input);
      acts.push({ a, input: input as Record<string, unknown> });
      if (answer.ok) waiting = [];
      return answer;
    },
  };
  const el = new FakeEl();
  const ctx: SurfaceCtx = {
    view: "vault",
    theme: "light",
    now: () => 0,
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
  const type = (value: string) => el.type({ ask: "vrq_1", af: "api_key" }, value);
  return { el, acts, press, type };
}

test("the request says who is asking, for what and why, as text", async () => {
  const r = await rig();
  assert.match(r.el.text, /Rook is asking for Lawmatics key/);
  assert.match(r.el.text, /To read the new/);
  assert.ok(!r.el.innerHTML.includes("<b>leads</b>"));
});

test("Save gives the typed value to the request and the value is never in the page", async () => {
  const r = await rig();
  r.type(SECRET);
  assert.ok(!r.el.innerHTML.includes(SECRET));
  await r.press({ a: "askgive", id: "vrq_1" });
  assert.deepEqual(r.acts, [
    { a: "vault.ask.give", input: { id: "vrq_1", values: [{ key: "api_key", value: SECRET }] } },
  ]);
  assert.match(r.el.text, /Saved\. Rook can use Lawmatics key now\./);
  assert.ok(!r.el.has("askgive"));
});

test("Save with a box left empty asks for the value and sends nothing", async () => {
  const r = await rig();
  await r.press({ a: "askgive", id: "vrq_1" });
  assert.equal(r.acts.length, 0);
  assert.match(r.el.text, /Type the value first\./);
});

test("Deny tells the one who asked; a refusal keeps the request and says why", async () => {
  const r = await rig({ ok: false, msg: "Only a manager of that folder can answer." });
  await r.press({ a: "askno", id: "vrq_1" });
  assert.deepEqual(r.acts, [{ a: "vault.ask.no", input: { id: "vrq_1" } }]);
  assert.match(r.el.text, /Only a manager of that folder can answer\./);
  assert.ok(r.el.has("askgive"));
});
