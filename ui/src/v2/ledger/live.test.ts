// live.ts over a fake capability client and the real live provider: what the record says about finished and unfinished work, one task's steps, and that nothing is made up where the server knows nothing.
import test from "node:test";
import assert from "node:assert/strict";
import { createTestClock } from "../clock.ts";
import { createLiveProvider } from "../provider/live.ts";
import type { LiveClient } from "../provider/types.ts";
import { FakeEl, flush } from "./fakedom.ts";
import { mount } from "./index.ts";
import { maps } from "./live.ts";
import type { LedgerPage, TaskView } from "./queries.ts";

const DAY = 86_400_000, MIN = 60_000;
const NOW = new Date(2026, 11, 17, 15, 0).getTime();
const agent = { whoKind: "agent", whoId: "agt_1", whoName: "Mira" };
const act = (runId: string, status: string, at: number, more: object = {}) => ({ runId, rootRun: runId, kind: "turn", ...agent, status, startedAt: at, updatedAt: at, usdMicros: 0, ...more });
const rows = [
  act("run_5", "running", NOW - 5 * MIN, { threadId: "thr_1" }),
  act("run_4", "failed", NOW - 20 * MIN, { name: "Send today’s emails" }),
  act("run_3", "succeeded", NOW - 60 * MIN, { threadId: "thr_gone" }),
  act("run_2", "stopped", NOW - DAY, { kind: "routine" }),
  act("run_1", "waiting", NOW - 30 * DAY, { whoKind: "person", whoId: "usr_1", whoName: "Jordan" }),
];
const node = (id: string, status: string, more: object = {}) => ({ id, rootRun: "run_4", depth: 0, kind: "turn", ...agent, status, startedAt: NOW - 20 * MIN, updatedAt: NOW - 10 * MIN, ...more });
const step = (seq: number, runId: string, text: string) => ({ rootRun: "run_4", seq, runId, at: NOW - 19 * MIN + seq * 1000, type: "step", payload: { icon: "read", text } });
const quiet = (seq: number) => ({ ...step(seq, "run_4", ""), type: "tool", payload: { phase: "call", id: `c${seq}` } });

type Answers = Record<string, (input: Record<string, unknown>) => unknown>;
const TREE: Answers = {
  "runs.activity.list": () => ({ rows }),
  "threads.list": () => ({ threads: [{ threadId: "thr_1", title: "Prices for spring" }] }),
  "runs.tree.get": () => ({
    nodes: [
      node("run_4", "failed", { name: "Send today’s emails", reason: "The mailbox was full." }),
      node("run_4b", "succeeded", { parentRun: "run_4", depth: 1, kind: "helper", name: "Check the list", whoId: "agt_2", whoName: "Otto" }),
    ],
    lastSeq: 9,
  }),
  "runs.events.list": () => ({ events: [quiet(1), step(2, "run_4", "Reading files"), step(3, "run_4", "Reading files"), step(4, "run_4b", "Searching the web"), step(5, "run_4", "Working")], lastSeq: 9 }),
};
function fake(over: Answers = {}) {
  const calls: { cap: string; input: Record<string, unknown> }[] = [];
  const answers = { ...TREE, ...over };
  const client: LiveClient = {
    async call(cap, input) {
      calls.push({ cap, input: input as Record<string, unknown> });
      const a = answers[cap];
      if (!a) throw Object.assign(new Error("no answer for " + cap), { code: "internal" });
      return a(input as Record<string, unknown>);
    },
  };
  return { calls, data: createLiveProvider(client, maps, createTestClock()) };
}
const refuse = (code: string, words: string) => () => { throw Object.assign(new Error(words), { code }); };
async function show(over: Answers, where: { view?: string; id?: string }) {
  const f = fake(over), el = new FakeEl(), opened: unknown[] = [];
  mount(el as unknown as HTMLElement, { theme: "light", data: f.data, now: () => NOW, later: () => () => {}, onAction: () => {}, onOpen: (t) => { opened.push(t); }, ...where });
  await flush();
  return { ...f, el, opened };
}

test("the record asks for finished work too", async () => {
  const { data, calls } = fake();
  await data.get("ledger.page", {});
  assert.deepEqual(calls[0], { cap: "runs.activity.list", input: { scope: "mine", finished: true, limit: 200 } });
});

test("each task says how it stands, and no count of calls is made up", async () => {
  const { el } = await show({}, { view: "ledger" });
  assert.match(el.text, /Today: 3 tasks\. 1 done, 1 failed, 1 still going\./);
  assert.match(el.text, /Send today’s emails Mira Failed 14:40/);
  assert.match(el.text, /Prices for spring Mira Still going 14:55/);
  assert.match(el.text, /Yesterday An automation Mira Stopped 15:00/);
  assert.match(el.text, /17 Nov .*Jordan Waiting/);
  assert.doesNotMatch(el.text, /calls|worked|tried again|undone/);
  assert.ok(!el.innerHTML.includes("l-bar"));
});

test("work in a chat without a title is called what it is", async () => {
  const { data } = fake();
  const p = (await data.get("ledger.page", {})) as LedgerPage;
  assert.equal(p.tasks.find((t) => t.id === "run_3")!.title, "A reply in a chat");
});

test("when the chats can not be read the record still shows, with plain names", async () => {
  const { el } = await show({ "threads.list": refuse("internal", "broken") }, { view: "ledger" });
  assert.match(el.text, /A reply in a chat Mira Still going/);
});

test("yesterday's work is never called today's", async () => {
  const { el } = await show({ "runs.activity.list": () => ({ rows: [act("run_2", "succeeded", NOW - DAY, { name: "Old" })] }) }, { view: "ledger" });
  assert.doesNotMatch(el.text, /Today/);
  assert.match(el.text, /Yesterday Old/);
});

test("a full list says it is not everything, and does not count a day it can not see the end of", async () => {
  const many = (at: (i: number) => number): Answers => ({ "runs.activity.list": () => ({ rows: Array.from({ length: 200 }, (_, i) => act(`run_${i}`, "succeeded", at(i), { name: `Task ${i}` })) }) });
  const all = await show(many((i) => NOW - i * 1000), { view: "ledger" });
  assert.match(all.el.text, /The newest 200 are shown\./);
  assert.doesNotMatch(all.el.text, /Today: /);
  const some = await show(many((i) => (i < 150 ? NOW - i * 1000 : NOW - 3 * DAY)), { view: "ledger" });
  assert.match(some.el.text, /Today: 150 tasks\. 150 done\./);
});

test("a task opens to its steps, its helper apart, the same step in a row told once", async () => {
  const { el, calls } = await show({}, { view: "task", id: "run_4" });
  assert.deepEqual(calls.find((c) => c.cap === "runs.tree.get")!.input, { runId: "run_4" });
  assert.match(el.text, /Send today’s emails Mira · Today 14:40/);
  assert.match(el.text, /How it turned out Failed\. The mailbox was full\./);
  assert.match(el.text, /Mira 3 steps Reading files: 2 times 14:41 Working 14:41/);
  assert.match(el.text, /Check the list 1 step Searching the web 14:41/);
  assert.doesNotMatch(el.text, /Worked|calls|acts|undefined/);
});

test("a task that still runs is not told as finished", async () => {
  const { el } = await show({ "runs.tree.get": () => ({ nodes: [node("run_4", "running")] }), "runs.events.list": () => ({ events: [] }) }, { view: "task", id: "run_4" });
  assert.match(el.text, /Where it stands Still going\./);
  assert.match(el.text, /No steps were noted\./);
});

test("a long task is read to its end, a page at a time", async () => {
  const page = (since: number) => Array.from({ length: since === 0 ? 500 : 3 }, (_, i) => step(since + i + 1, "run_4", `Step ${since + i + 1}`));
  const { data, calls } = fake({ "runs.tree.get": () => ({ nodes: [node("run_4", "succeeded")] }), "runs.events.list": (i) => ({ events: page(Number(i["since"] ?? 0)) }) });
  const t = (await data.get("ledger.task", { id: "run_4" })) as TaskView;
  assert.deepEqual(calls.filter((c) => c.cap === "runs.events.list").map((c) => c.input["since"]), [0, 500]);
  assert.equal(t.steps[0]!.rows.length, 503);
});

test("a task that is not there says so; one that could not be read offers to try again", async () => {
  const gone = await show({ "runs.tree.get": refuse("permission.not_found", "That run is not available.") }, { view: "task", id: "run_x" });
  assert.match(gone.el.text, /Nothing here/);
  assert.doesNotMatch(gone.el.text, /Try again/);
  let down = true;
  const lost = await show({ "runs.tree.get": (i) => { if (down) refuse("internal", "The server is busy.")(); return TREE["runs.tree.get"]!(i); } }, { view: "task", id: "run_4" });
  assert.match(lost.el.text, /The server is busy\. Try again/);
  assert.doesNotMatch(lost.el.text, /Nothing here/);
  down = false;
  lost.el.pressData({ la: "retry" });
  await flush();
  assert.match(lost.el.text, /Reading files/);
});

test("a record that could not be read never says nothing has run", async () => {
  const { el } = await show({ "runs.activity.list": refuse("internal", "The server is busy.") }, { view: "ledger" });
  assert.match(el.text, /The server is busy\. Try again/);
  assert.doesNotMatch(el.text, /Nothing has run yet/);
});

test("an agent's name opens its page, a person's opens nothing", async () => {
  const jordan = node("run_4", "succeeded", { whoKind: "person", whoId: "usr_1", whoName: "Jordan" });
  const { el } = await show({ "runs.tree.get": () => ({ nodes: [jordan] }) }, { view: "task", id: "run_4" });
  assert.ok(!el.innerHTML.includes('data-kind="agent"'));
  assert.match(el.text, /Jordan/);
  assert.ok((await show({}, { view: "task", id: "run_4" })).el.innerHTML.includes('data-kind="agent" data-k="agt_1"'));
});

test("the quick find and a change to a skill have no map: refused, never invented", async () => {
  const { data, calls } = fake();
  await assert.rejects(() => data.act("ledger.change", { id: "x", do: "retire" }), /not available/);
  assert.equal(await data.get("ledger.find", { q: "add leads" }), null);
  assert.equal(calls.length, 0);
  assert.ok(data.gaps().some((g) => g.name === "ledger.change"));
});

test("Open the full record shows the whole record, never one run called all", async () => {
  const { el, calls } = await show({}, { id: "all" });
  assert.match(el.text, /Today: 3 tasks/);
  assert.equal(calls.some((c) => c.cap === "runs.tree.get"), false);
});

test("a company where nothing has run says so", async () => {
  const { el } = await show({ "runs.activity.list": () => ({ rows: [] }) }, { view: "ledger" });
  assert.match(el.text, /Nothing has run yet\./);
});

test("a person has their letters and not an agent's face, and a lost line offers to try again once", async () => {
  const { el } = await show({}, { view: "ledger" });
  const jordan = el.innerHTML.split('class="l-row').find((r) => r.includes("Jordan")) ?? "";
  assert.match(jordan, /class="vfp"[^>]*aria-label="Jordan"[^>]*>J</);
  assert.doesNotMatch(jordan, /v2-faces/);
  const lost = await show({ "runs.activity.list": () => { throw new TypeError("fetch failed"); } }, { view: "ledger" });
  assert.equal(lost.el.innerHTML.match(/try again/gi)?.length, 1, lost.el.innerHTML);
});

test("work whose job is still open is not called done, and its page says what its row says", async () => {
  const job = { id: "tsk_1", state: "doing", threadId: "thr_gone", assigned: { kind: "agent", id: rows[2]!.whoId } };
  const older = act("run_0", "succeeded", NOW - 90 * MIN, { threadId: "thr_gone", whoId: rows[2]!.whoId });
  const newest = { ...rows[2]!, threadId: "thr_gone" };
  const answers = { "runs.activity.list": () => ({ rows: [newest, older] }), "tasks.list": () => ({ tasks: [job] }) };
  const f = fake(answers);
  const p = (await f.data.get("ledger.page", {})) as LedgerPage;
  assert.deepEqual(p.tasks.map((t) => [t.id, t.state]), [["run_3", "waiting"], ["run_0", "done"]]);
  assert.deepEqual(f.calls.find((c) => c.cap === "tasks.list")?.input, { scope: "all", states: ["todo", "doing", "in_review", "awaiting_approval"], includeSnoozed: true, limit: 200 });
  for (const [id, heading, outcome] of [["run_3", "Where it stands", "Waiting."], ["run_0", "How it turned out", "Done."]] as const) {
    const one = fake({ ...answers, "runs.tree.get": () => ({ nodes: [node(id, "succeeded", { threadId: "thr_gone" })], lastSeq: 0 }) });
    const v = (await one.data.get("ledger.task", { id })) as TaskView;
    assert.deepEqual([v.heading, v.outcome], [heading, outcome]);
  }
});
