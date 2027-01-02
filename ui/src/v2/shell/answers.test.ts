// Every kind of question can be answered from the need-you panel and from the phone, and what goes to the server is what was picked and written.
import assert from "node:assert/strict";
import test from "node:test";
import { createTestClock } from "../clock.ts";
import { createLiveProvider } from "../provider/index.ts";
import { viewAsk } from "../phone/ask.ts";
import type { AskUi } from "../phone/ask.ts";
import { makeClick } from "../phone/click.ts";
import type { Host } from "../phone/click.ts";
import { maps as phoneMaps } from "../phone/live.ts";
import type { Asks } from "../phone/types.ts";
import { asksOf, maps } from "./live.ts";
import { trayHtml } from "./panels.ts";
import type { Ask } from "./types.ts";

const options = [{ key: "a", label: "Monday" }, { key: "b", label: "Friday" }];
const task = (data: Record<string, unknown>) => ({ id: "t1", kind: "answer", title: "Which day?", createdBy: "agt_mira", actions: [{ key: "answer" }, { key: "dismiss" }], blocks: [{ type: "question", v: 1, data: { prompt: "Which day?", ...data } }] });
const KINDS = {
  one: { mode: "single", options },
  oneOrOwn: { mode: "single", options, allowOther: true },
  several: { mode: "multi", options },
  severalOrOwn: { mode: "multi", options, allowOther: true },
  typed: { mode: "free" },
};

const panel = (data: Record<string, unknown>, o: { picked?: Record<string, string[]>; typed?: Record<string, string> } = {}) =>
  trayHtml({ asks: asksOf({ items: [{ task: task(data) }] }), projects: [], dark: false, away: false, ...o });

test("the card for many helpers has Start and Not now, and each sends its own answer", async () => {
  const card = { id: "t1", kind: "answer", title: "Start the swarm: read the reviews", createdBy: "agt_mira", workingNotes: { "engine.limit": "swarm:swm_1" }, actions: [{ key: "answer", label: "Start" }, { key: "dismiss", label: "Not now" }] };
  const html = trayHtml({ asks: asksOf({ items: [{ task: card }] }), projects: [], dark: false, away: false });
  assert.match(html, />Start</);
  assert.match(html, />Not now</);
  const sent: unknown[] = [];
  const call = async (cap: string, input: unknown): Promise<unknown> => (cap === "tasks.act" ? void sent.push(input) : { items: [{ task: card }] });
  const p = createLiveProvider({ call }, maps, createTestClock());
  await p.act("shell.approve", { ask: "t1", key: "answer" });
  await p.act("shell.reject", { ask: "t1", key: "dismiss" });
  assert.deepEqual(sent, [{ taskId: "t1", action: "answer" }, { taskId: "t1", action: "dismiss" }]);
});

test("the panel draws the right controls for each kind of question", () => {
  const role = (html: string) => [...new Set([...html.matchAll(/role="(radio|checkbox)"/g)].map((m) => m[1]))];
  assert.deepEqual([role(panel(KINDS.one)), role(panel(KINDS.several)), role(panel(KINDS.typed))], [["radio"], ["checkbox"], []]);
  assert.doesNotMatch(panel(KINDS.one), /x7-own/);
  assert.match(panel(KINDS.oneOrOwn), /x7-own[^>]*placeholder="Your own answer"/);
  assert.match(panel(KINDS.typed), /x7-own[^>]*placeholder="Your answer"/);
  /* a card with choices is approved, one with only words to write is answered */
  for (const [kind, data] of Object.entries(KINDS)) assert.match(panel(data), new RegExp(`data-pick="" disabled>Answer<`), "nothing is answered for the person");
  assert.match(panel(KINDS.several, { picked: { t1: ["b", "a"] } }), /data-pick="a b">Answer</);
  assert.match(panel(KINDS.typed, { typed: { t1: "Sunday" } }), /value="Sunday"[\s\S]*data-pick="">Answer</);
});

test("only the choice the agent named stands picked beforehand, and the person's own pick replaces it", () => {
  const said = panel({ ...KINDS.one, suggested: "b" });
  assert.match(said, /aria-checked="true" data-act="pick" data-ask="t1" data-pick="b"/);
  assert.match(said, /data-pick="b">Answer</);
  assert.match(panel({ ...KINDS.one, suggested: "b" }, { picked: { t1: ["a"] } }), /data-pick="a">Answer</);
  assert.match(panel({ ...KINDS.one, suggested: "b" }, { picked: { t1: [] } }), /data-pick="" disabled>/);
  for (const data of [{ ...KINDS.one, suggested: "z" }, { ...KINDS.several, suggested: "b" }]) assert.doesNotMatch(panel(data), /aria-checked="true"|x7-sug/);
});

test("the panel sends what was picked and written", async () => {
  const sent: unknown[] = [];
  const call = async (cap: string, input: unknown): Promise<unknown> => (cap === "tasks.act" ? void sent.push(input) : { items: [{ task: task(KINDS.severalOrOwn) }] });
  const p = createLiveProvider({ call }, maps, createTestClock());
  await p.act("shell.approve", { ask: "t1", key: "answer", picks: ["a", "b"] });
  await p.act("shell.approve", { ask: "t1", key: "answer", picks: ["a"], text: " and Sunday " });
  await p.act("shell.approve", { ask: "t1", key: "answer", picks: [], text: "Sunday" });
  assert.deepEqual(sent, [{ keys: ["a", "b"] }, { keys: ["a"], text: "and Sunday" }, { keys: [], text: "Sunday" }].map((answer) => ({ taskId: "t1", action: "answer", answer })));
});

async function phone(data: Record<string, unknown>) {
  const sent: unknown[] = [];
  const answers: Record<string, unknown> = { "tasks.needs_you": { items: [{ task: task(data) }], total: 1 }, "tasks.act": {}, "threads.list_with_state": { threads: [] } };
  const call = async (cap: string, input: unknown): Promise<unknown> => {
    if (!(cap in answers)) throw new Error("no such capability: " + cap);
    if (cap === "tasks.act") sent.push((input as { answer?: unknown }).answer);
    return answers[cap];
  };
  const p = createLiveProvider({ call }, phoneMaps, createTestClock());
  const asks = (await p.get("phone.asks", {})) as Asks;
  const u: AskUi = { id: "", pick: {}, ev: false, more: false, how: false, say: false, notes: {}, done: "" };
  const done: Array<Promise<unknown>> = [];
  const clock = createTestClock();
  const acts = { get: p.get.bind(p), act: (n: string, i: unknown) => { const r = p.act(n, i); done.push(r.then(String, String)); return r; } };
  const press = async (a: string, d: Record<string, string> = {}): Promise<void> => {
    const b = { dataset: { a, id: "t1", ...d } };
    const host = { el: { contains: () => true, querySelector: () => null }, ctx: () => ({ data: acts, onAction: () => undefined, onOpen: () => undefined, later: (ms: number, fn: () => void) => clock.later(ms, fn) }), D: { asks }, u: { ask: u }, undoCancel: {}, render: () => undefined, view: () => "ask", reloadAsks: async () => undefined } as unknown as Host;
    makeClick(host)({ target: { closest: () => b } } as unknown as MouseEvent);
    await Promise.all(done);
    await new Promise((r) => setImmediate(r));
  };
  return { u, press, sent, html: () => viewAsk(asks, u) };
}
const OFF = /class="ak-go" data-a="approve" data-id="t1" disabled>Answer</;

test("on the phone, one choice", async () => {
  const w = await phone(KINDS.one);
  assert.match(w.html(), OFF);
  await w.press("approve");
  assert.deepEqual(w.sent, [], "nothing picked, nothing sent");
  await w.press("pick", { i: "0" });
  await w.press("pick", { i: "1" });
  await w.press("approve");
  assert.deepEqual(w.sent, [{ keys: ["b"] }]);
});

test("on the phone, several choices: each press ticks or unticks", async () => {
  const w = await phone(KINDS.several);
  await w.press("pick", { i: "0" });
  await w.press("pick", { i: "1" });
  await w.press("pick", { i: "0" });
  await w.press("pick", { i: "0" });
  assert.equal(w.html().match(/aria-pressed="true"/g)?.length, 2);
  await w.press("approve");
  assert.deepEqual(w.sent, [{ keys: ["b", "a"] }]);
});

test("on the phone, your own words, alone or with ticks", async () => {
  const w = await phone(KINDS.severalOrOwn);
  assert.match(w.html(), /data-in="note"[^>]*placeholder="Your own answer"/);
  await w.press("pick", { i: "0" });
  w.u.notes["t1"] = "and Sunday";
  await w.press("approve");
  assert.deepEqual(w.sent, [{ keys: ["a"], text: "and Sunday" }]);
});

test("on the phone, a typed question", async () => {
  const w = await phone(KINDS.typed);
  assert.match(w.html(), OFF);
  assert.match(w.html(), /placeholder="Your answer"/);
  w.u.notes["t1"] = "Sunday";
  assert.doesNotMatch(w.html(), OFF);
  await w.press("approve");
  assert.deepEqual(w.sent, [{ keys: [], text: "Sunday" }]);
});
