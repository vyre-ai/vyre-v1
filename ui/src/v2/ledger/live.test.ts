// live.ts over a fake capability client and the real live provider: what the maps answer from runs.*, and that a name with no map is refused, never invented.
import test from "node:test";
import assert from "node:assert/strict";
import { createTestClock } from "../clock.ts";
import { createLiveProvider } from "../provider/live.ts";
import type { LiveClient } from "../provider/types.ts";
import { FakeEl, flush } from "./fakedom.ts";
import { mount } from "./index.ts";
import { maps } from "./live.ts";
import type { LedgerPage, TaskView } from "./queries.ts";

const T0 = 1765965000000; // 2025-12-17 09:50 UTC
const rows = [
  { runId: "run_2", rootRun: "run_2", kind: "turn", name: "Send today’s emails", whoKind: "agent", whoId: "agt_1", whoName: "Mira", status: "failed", startedAt: T0 + 600000, updatedAt: T0 + 1200000 },
  { runId: "run_1", rootRun: "run_1", kind: "helper", whoKind: "agent", whoId: "agt_2", whoName: "Otto", status: "succeeded", startedAt: T0, updatedAt: T0 + 60000 },
  { runId: "run_0", rootRun: "run_0", kind: "turn", name: "Old run", whoKind: "person", status: "stopped", startedAt: T0 - 172800000, updatedAt: T0 - 172800000 },
];
function fake() {
  const calls: { cap: string; input: unknown }[] = [];
  const client: LiveClient = {
    async call(cap, input) {
      calls.push({ cap, input });
      if (cap === "runs.activity.list") return { rows };
      if (cap === "runs.steps") return { steps: [{ step: "read_leads", attempt: 1, state: "succeeded", startedAt: T0 }, { step: "add_leads", attempt: 1, state: "failed", error: { code: "x", message: "3 were already in the campaign" }, startedAt: T0 + 120000 }, { step: "undo_add", attempt: 1, state: "stopped", startedAt: T0 + 180000 }] };
      return {};
    },
  };
  return { calls, data: createLiveProvider(client, maps, createTestClock()) };
}

test("the day's tasks are the person's runs, newest first, with the newest day as today", async () => {
  const { data, calls } = fake();
  const p = (await data.get("ledger.page", {})) as LedgerPage;
  assert.deepEqual(calls[0], { cap: "runs.activity.list", input: { scope: "mine", limit: 200 } });
  assert.deepEqual(p.tasks.map((t) => t.id), ["run_2", "run_1", "run_0"]);
  assert.equal(p.tasks[0]!.title, "Send today’s emails");
  assert.equal(p.tasks[1]!.title, "helper");
  assert.equal(p.tasks[0]!.who.name, "Mira");
  assert.deepEqual([p.tasks[0]!.failed, p.tasks[1]!.worked, p.tasks[2]!.undone], [1, 1, 1]);
  assert.deepEqual(p.tasks.map((t) => t.today), [true, true, false]);
  assert.equal(p.tasks[0]!.day, "2025-12-17");
  assert.deepEqual(p.checks, []);
});

test("one task is its step log, each step a call with its verdict", async () => {
  const { data, calls } = fake();
  const pg = (await data.get("ledger.page", {})) as LedgerPage;
  const t = (await data.get("ledger.task", { id: "run_2", row: pg.tasks[0] })) as TaskView;
  assert.deepEqual(calls.at(-1), { cap: "runs.steps", input: { runId: "run_2" } });
  assert.deepEqual(t.tally, { worked: 1, failed: 1, undone: 1 });
  assert.equal(t.title, "Send today’s emails");
  assert.deepEqual(t.steps[0]!.rows.map((x) => (x.t === "call" ? x.verdict : "")), ["ok", "fail", "undone"]);
  assert.equal(t.outcome, "It failed.");
  assert.equal(await data.get("ledger.task", { id: "run_9", row: null }), null);
});

test("the quick find and a change to a skill have no map: refused, never invented", async () => {
  const { data, calls } = fake();
  const n = calls.length;
  await assert.rejects(() => data.act("ledger.change", { id: "x", do: "retire" }), /not available/);
  assert.equal(await data.get("ledger.find", { q: "add leads" }), null);
  assert.equal(calls.length, n);
  assert.ok(data.gaps().some((g) => g.name === "ledger.change"));
});

test("the surface renders the live day and one task", async () => {
  const { data } = fake();
  const ctx = { theme: "light" as const, data, now: () => 0, later: () => () => {}, onAction: () => {}, onOpen: () => {} };
  const el = new FakeEl();
  mount(el as unknown as HTMLElement, { ...ctx, view: "ledger" });
  await flush();
  assert.match(el.text, /Today: 2 calls across 2 tasks\. 1 worked, 1 failed and were tried again, 0 undone\./);
  const t = new FakeEl();
  mount(t as unknown as HTMLElement, { ...ctx, view: "task", id: "run_2" });
  await flush();
  assert.match(t.text, /Send today’s emails/);
  assert.match(t.text, /add_leads: 3 were already in the campaign/);
});

test("Open the full record shows the whole record, never one run called all", async () => {
  const { data, calls } = fake();
  const el = new FakeEl();
  mount(el as unknown as HTMLElement, { theme: "light" as const, data, id: "all", now: () => 0, later: () => () => {}, onAction: () => {}, onOpen: () => {} });
  await flush();
  assert.match(el.text, /Today: 2 calls across 2 tasks/);
  assert.equal(calls.some((c) => c.cap === "runs.steps"), false);
});

test("a company where nothing has run says so", async () => {
  const data = createLiveProvider({ call: async () => ({ rows: [] }) }, maps, createTestClock());
  const el = new FakeEl();
  mount(el as unknown as HTMLElement, { theme: "light" as const, data, view: "ledger", now: () => 0, later: () => () => {}, onAction: () => {}, onOpen: () => {} });
  await flush();
  assert.match(el.text, /Nothing has run yet\./);
});
