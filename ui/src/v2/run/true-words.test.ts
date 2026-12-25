// A real Space: a loop does not say who sees it, that all is fine, or that a change was made, unless it knows. Live maps, a fake client that answers.
import test from "node:test";
import assert from "node:assert/strict";
import { createLiveProvider } from "../provider/live.ts";
import { createTestClock } from "../clock.ts";
import { fakeCtx, fakeEl, flush, pressables, words } from "../settings/test-dom.ts";
import { maps } from "./live.ts";
import { mount } from "./index.ts";

/** Press the thing with this data-a, as a browser would: only itself answers closest("[data-a]"). */
const tap = (el: ReturnType<typeof fakeEl>, a: string): void => {
  const b = pressables(el).find((x) => x.dataset.a === a);
  assert.ok(b, `nothing to press for ${a}`);
  const target = { dataset: b.dataset, closest: (sel: string) => (sel === "[data-a]" ? target : null) };
  for (const f of el._l["click"] ?? []) f({ target, stopPropagation() {}, preventDefault() {} });
};
const BASE = { id: "auto_1", name: "Send the weekly report", triggers: ["schedule"], status: "on", kind: "space", ownerId: "usr_o" };
const open = async (view: "loop" | "board" | "project", auto: Record<string, unknown> = {}, id = "auto_1") => {
  const a = { ...BASE, ...auto };
  const answers: Record<string, unknown> = { "automations.list": { automations: [a] }, "automations.get": { automation: { ...a, definition: { nodes: [] } } }, "runs.list": { runs: [] } };
  const client = { call: async (cap: string) => { if (cap in answers) return answers[cap]; throw new Error("no " + cap); } };
  const el = Object.assign(fakeEl(), { removeAttribute: () => undefined, isConnected: true });
  const k = fakeCtx({}, { view, id });
  k.ctx.data = createLiveProvider(client, maps, createTestClock());
  mount(el as unknown as HTMLElement, k.ctx);
  await flush();
  await flush();
  return { el, k };
};

test("a kept loop does not say who it is shared with", async () => {
  const { el } = await open("loop");
  assert.match(words(el), /Send the weekly report/i);
  assert.equal(pressables(el).some((b) => b.dataset.a === "who"), false);
});

test("a kept loop with no sentence is its name, not a made up one", async () => {
  const { el } = await open("loop");
  assert.doesNotMatch(words(el), /schedule, send the weekly report\./i, words(el));
});

test("a kept loop does not claim to run it, or that no run happened when one did", async () => {
  const { el } = await open("board", { lastRun: { at: 1, status: "succeeded" } });
  tap(el, "row");
  assert.doesNotMatch(words(el), /No runs yet/);
});

test("the board does not say All fine when a loop's last run failed", async () => {
  const { el } = await open("board", { lastRun: { at: 1, status: "failed", why: "The mail did not send." } });
  assert.doesNotMatch(words(el), /All fine/);
});

const openSay = async (view: "loop" | "board") => {
  const a = { ...BASE };
  const client = { call: async (cap: string) => { if (cap === "automations.list") return { automations: [a] }; if (cap === "automations.get") return { automation: { ...a, definition: { nodes: [] } } }; if (cap === "runs.list") return { runs: [] }; throw new Error("no " + cap); } };
  const el = Object.assign(fakeEl(), { removeAttribute: () => undefined, isConnected: true });
  const k = fakeCtx({}, { view, id: "auto_1" });
  k.ctx.data = createLiveProvider(client, maps, createTestClock());
  const s = mount(el as unknown as HTMLElement, k.ctx);
  await flush();
  await flush();
  return { el, s, k };
};

test("a kept loop takes no step edit it cannot save", async () => {
  const { s } = await openSay("loop");
  assert.equal(s.say?.("wait 2 days"), false);
});

test("asking about a loop does not stay Understood when it was not sent", async () => {
  const { el, s } = await openSay("board");
  tap(el, "row");
  s.say?.("send it on Mondays instead");
  await flush();
  await flush();
  assert.match(words(el), /That was not sent\./);
  assert.doesNotMatch(words(el), /Understood/);
});

test("a loop that could not be started is not left on the board", async () => {
  const { el, s } = await openSay("board");
  s.say?.("Every Monday, send me the unpaid invoices");
  tap(el, "addgo");
  await flush();
  await flush();
  assert.match(words(el), /It was not started/);
  assert.equal(pressables(el).some((b) => b.dataset.a === "row" && b.dataset.id !== "auto_1"), false);
});

test("a refused Start keeps the typed sentence in the box, and never says Started", async () => {
  const { el, s } = await openSay("board");
  s.say?.("Every Monday, send me the unpaid invoices");
  tap(el, "addgo");
  assert.doesNotMatch(words(el), /Started\./);
  await flush();
  await flush();
  assert.match(words(el), /unpaid invoices/i);
  assert.ok(pressables(el).some((b) => b.dataset.a === "addgo"), "Start can be pressed again");
});

test("a kept loop's keeper keeps it working, it is not said to run it", async () => {
  const { el } = await open("project", { keeper: "mira" }, "space");
  tap(el, "prow");
  assert.match(words(el), /keeps it working/);
  assert.doesNotMatch(words(el), /runs it/);
});

test("Understood is said only once the change was taken", async () => {
  const { el, s, k } = await openSay("board");
  let done: (v: unknown) => void = () => undefined;
  k.ctx.data.act = () => new Promise((r) => { done = r; });
  tap(el, "row");
  s.say?.("send it on Mondays instead");
  await flush();
  assert.doesNotMatch(words(el), /Understood/);
  done({ ok: true });
  await flush();
  await flush();
  assert.match(words(el), /Understood\./);
});
