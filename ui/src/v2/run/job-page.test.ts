// A kept job's own page: it says who it really waits on, and it can be run now.
import test from "node:test";
import assert from "node:assert/strict";
import { createLiveProvider } from "../provider/live.ts";
import { createTestClock } from "../clock.ts";
import { fakeCtx, fakeEl, flush, pressables, words } from "../settings/test-dom.ts";
import { maps } from "./live.ts";
import { mount } from "./index.ts";
import { valueLines } from "./one-run.ts";
import { nameAgents } from "./words.ts";

const tap = (el: ReturnType<typeof fakeEl>, a: string): void => {
  const b = pressables(el).find((x) => x.dataset.a === a);
  assert.ok(b, `nothing to press for ${a}`);
  const target = { dataset: b.dataset, closest: (sel: string) => (sel === "[data-a]" ? target : null) };
  for (const f of el._l["click"] ?? []) f({ target, stopPropagation() {}, preventDefault() {} });
};
const settle = async (): Promise<void> => {
  for (let i = 0; i < 8; i++) await flush();
};
const AUTO = { id: "auto_1", name: "Tell me the hearings", triggers: ["schedule"], status: "on", kind: "personal", ownerId: "usr_o", keeper: "agt_s" };
const RUN = { id: "run_1", startedAt: 1, status: "waiting", waitReason: "approval", kind: "automation" };
const WORK = { id: "tsk_w", kind: "work", state: "doing", assigned: { kind: "agent", id: "agt_s" }, dependsOn: [] as string[], threadId: "thr_1" };
type Space = { tasks?: unknown[]; inChat?: unknown[]; byId?: Record<string, unknown>; asked?: unknown[]; status?: string };
const open = async (space: Space = {}) => {
  const a = { ...AUTO, status: space.status ?? "on" };
  const answers: Record<string, (i: Record<string, unknown>) => unknown> = {
    "automations.list": () => ({ automations: [a] }),
    "automations.get": () => ({ automation: { ...a, definition: { nodes: [{ id: "ai", key: "ai" }] } } }),
    "agents.list": () => ({ agents: [{ agentId: "agt_s", name: "Scout", ownerId: "usr_o" }] }),
    "runs.list": () => ({ runs: [RUN] }),
    "runs.get": () => ({ run: RUN }),
    "runs.steps": () => ({ steps: [{ step: "ai", attempt: 1, state: "waiting" }] }),
    // by run: the work. By the chat it runs in: what was asked there. The same split the Space makes
    "tasks.list": (i) => ({ tasks: i["scope"] === "run" ? (space.tasks ?? [WORK]) : (space.inChat ?? []).filter((t) => (t as { source: { id: string } }).source.id === i["sourceId"]) }),
    "tasks.get": (i) => ({ task: space.byId?.[String(i["taskId"])] }),
    "tasks.needs_you": () => ({ items: space.asked ?? [] }),
    "automations.run": () => ({ runId: "run_2" }),
  };
  const calls: Array<[string, Record<string, unknown>]> = [];
  const client = {
    call: async (cap: string, i: unknown) => {
      calls.push([cap, i as Record<string, unknown>]);
      const f = answers[cap];
      if (!f) throw new Error("no " + cap);
      return f(i as Record<string, unknown>);
    },
  };
  const el = Object.assign(fakeEl(), { removeAttribute: () => undefined, isConnected: true });
  const k = fakeCtx({}, { view: "loop", id: "auto_1" });
  k.ctx.data = createLiveProvider(client, maps, createTestClock());
  k.ctx.now = () => 1000;
  const s = mount(el as unknown as HTMLElement, k.ctx);
  await settle();
  return { el, s, calls };
};
const runsTab = async (space: Space = {}) => {
  const p = await open(space);
  const b = pressables(p.el).find((x) => x.dataset.a === "ptab" && x.dataset.v === "runs");
  assert.ok(b, "no Runs tab");
  const target = { dataset: b.dataset, closest: (sel: string) => (sel === "[data-a]" ? target : null) };
  for (const f of p.el._l["click"] ?? []) f({ target, stopPropagation() {}, preventDefault() {} });
  await settle();
  return p;
};

test("an agent at work is said to be working, not waiting for your OK", async () => {
  const { el } = await runsTab();
  assert.match(words(el), /Scout is working on it/);
  assert.doesNotMatch(words(el), /Waits for your OK|Needs approval/);
});

test("the opened run says the same and does not send you to Needs you", async () => {
  const { el } = await runsTab();
  tap(el, "onerun");
  await settle();
  assert.doesNotMatch(words(el), /Needs you/);
  assert.match(words(el), /Scout is working on it\./);
});

test("a question the agent put to a person is still said to wait", async () => {
  const q = { id: "tsk_q", kind: "answer", state: "todo", assigned: { kind: "person", id: "usr_o" }, dependsOn: [] };
  const { el } = await runsTab({ tasks: [{ ...WORK, dependsOn: ["tsk_q"] }], byId: { tsk_q: q } });
  assert.match(words(el), /Waits for your OK/);
});

test("an action held in the agent's chat is still said to wait", async () => {
  const { el } = await runsTab({ asked: [{ task: { id: "tsk_h" }, yourTurn: true }] });
  assert.match(words(el), /Waits for your OK/);
});

// a question the agent asks in its chat belongs to the chat, not to the run, and needs_you by chat does not list it
test("a question the agent asks in its chat is said to wait", async () => {
  const q = { id: "tsk_c", kind: "answer", state: "todo", assigned: { kind: "person", id: "usr_o" }, dependsOn: [], source: { kind: "chat", id: "thr_1" } };
  const { el } = await runsTab({ inChat: [q] });
  assert.match(words(el), /Waits for your OK/);
  assert.doesNotMatch(words(el), /is working on it/);
  tap(el, "onerun");
  await settle();
  assert.match(words(el), /Answer it in Needs you/);
  assert.doesNotMatch(words(el), /is working on it/);
});

test("work handed in for your review is still said to wait", async () => {
  const { el } = await runsTab({ tasks: [{ ...WORK, state: "awaiting_approval", approver: { kind: "person", id: "usr_o" } }] });
  assert.match(words(el), /Waits for your OK/);
});

test("Run now asks the product to run it", async () => {
  const { el, calls } = await open();
  tap(el, "runnow");
  await settle();
  const sent = calls.filter(([c]) => c === "automations.run");
  assert.equal(sent.length, 1);
  assert.equal(sent[0]?.[1]["automationId"], "auto_1");
});

test("a paused job offers no Run now", async () => {
  const { el } = await open({ status: "paused" });
  assert.equal(pressables(el).some((b) => b.dataset.a === "runnow"), false);
});

test("the opened step shows the agent by name, no codes and no empty lines", () => {
  nameAgents([{ id: "agt_ec028017ceefaf270b", name: "Scout" }]);
  const rows = valueLines({ mode: "task", agentId: "agt_ec028017ceefaf270b", taskId: "tsk_ec028017ceefaf270c", note: "", extra: {}, answer: "Three hearings" });
  assert.deepEqual(rows, [["agent", "Scout"], ["answer", "Three hearings"]]);
});
