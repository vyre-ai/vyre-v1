// What a tester found missing on a goal's own page: why it is stuck and the two answers, a countdown in words, a draft's steps before Start, and your own work on the first page.
import assert from "node:assert/strict";
import test from "node:test";
import type { CapMap } from "../../../../generated/types.ts";
import { validateInput } from "../../../../generated/validators.ts";
import { createTestClock } from "../clock.ts";
import { createLiveProvider } from "../provider/live.ts";
import type { LiveClient } from "../provider/types.ts";
import { createMaps } from "./live.ts";
import type { GoalsGet } from "./live.ts";
import { rig } from "./rig.ts";
import type { Activity, GoalSnap } from "./queries.ts";

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 17, 10, 0);

type Goal = GoalsGet["goal"];
const goal = (o: Partial<Goal> = {}): Goal => ({
  id: "gol_1", title: "Collect the unpaid invoices", finish: { kind: "number", line: "No invoice is unpaid", target: 0, unit: "unpaid invoices", direction: "down", source: { kind: "records", label: "the books" } },
  deadline: NOW + 5 * DAY, owner: "usr_me", leadAgentId: "agt_mira", helpers: [], budget: {}, rhythm: { every: "day" }, zone: "UTC", permissions: [], status: "active",
  progress: { value: 7, target: 0, start: 20, readAt: NOW }, spentMicros: 0, createdAt: NOW - 5 * DAY, ...o,
});
const get = (g: Partial<Goal> = {}, more: Partial<GoalsGet> = {}): GoalsGet => ({ goal: goal(g), tasks: [], waiting: [], activity: [], ...more });

// the names are the server's own, so a wrong one is a type error
const STUCK: Partial<CapMap["tasks.list"]["out"]["tasks"][number]> & { assigned: { kind: "person"; id: string } } = { id: "tsk_stuck", kind: "unblock", title: "Stuck: Collect the unpaid invoices", summary: "Two customers say they never got the invoice.\nOptions: 1. Give another address 2. Drop them", state: "todo", assigned: { kind: "person", id: "usr_me" }, createdAt: NOW - DAY };

interface Fx { calls: { cap: string; input: unknown }[]; client: LiveClient }
function fake(g: GoalsGet, o: { stuck?: unknown[]; due?: Record<string, number> } = {}): Fx {
  const calls: Fx["calls"] = [];
  return {
    calls,
    client: {
      async call(cap, input) {
        calls.push({ cap, input });
        const wrong = validateInput(cap, 1, input); // the server's own rule: what it refuses is refused here too
        if (wrong.length) throw new Error(`${cap}: ${wrong.join(", ")}`);
        if (cap === "goals.get") return g;
        if (cap === "tasks.list") {
          const mine = (o.stuck ?? []).filter((t) => (input as { scope: string }).scope !== "mine" || (t as typeof STUCK).assigned.id === "usr_me");
          return { tasks: mine, total: mine.length };
        }
        if (cap === "tasks.get") return { task: { due: o.due?.[(input as { taskId: string }).taskId] } };
        if (cap === "agents.list") return { agents: [{ agentId: "agt_mira", name: "Mira" }] };
        if (cap === "session.me") return { id: "usr_me" };
        return {};
      },
    },
  };
}
const provider = (f: Fx) => createLiveProvider(f.client, createMaps((c, i) => f.client.call(c, i)), createTestClock());
const snap = async (f: Fx): Promise<GoalSnap> => (await provider(f).get("goal.snap", { id: "gol_1" })) as GoalSnap;
/** The words a person reads: the markup without its tags. */
const words = (html: string): string => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const page = async (f: Fx, start: string[] = []) => rig("goal", start, "light", provider(f), "gol_1");

const stuckGoal = () => get({ status: "stuck", statusReason: "Two customers say they never got the invoice." });

test("a stuck goal says so on its own page, with the reason and both answers, and answers through tasks.act", async () => {
  const f = fake(stuckGoal(), { stuck: [{ ...STUCK, id: "tsk_old", state: "done" }, STUCK] });
  const r = await page(f);
  const text = words(r.html());
  assert.match(text, /Stuck/);
  assert.match(text, /Two customers say they never got the invoice\./);
  assert.match(text, /1\. Give another address 2\. Drop them/);
  assert.match(text, /Done, continue/);
  assert.match(text, /Can&#39;t do this|Can't do this/);
  await r.press("answer", "resolved");
  assert.deepEqual(f.calls.find((c) => c.cap === "tasks.act")?.input, { taskId: "tsk_stuck", action: "resolved" });
  f.calls.length = 0;
  await r.press("answer", "cannot");
  assert.deepEqual(f.calls.find((c) => c.cap === "tasks.act")?.input, { taskId: "tsk_stuck", action: "cannot", note: "Can't do this" });
  r.unmount();
});

test("someone who is not the owner sees why a goal is stuck, and no buttons", async () => {
  const theirs = get({ owner: "usr_ana", status: "stuck", statusReason: "Two customers say they never got the invoice." });
  const r = await page(fake(theirs, { stuck: [{ ...STUCK, assigned: { kind: "person", id: "usr_ana" } }] }));
  assert.match(words(r.html()), /Two customers say they never got the invoice\./);
  assert.doesNotMatch(r.html(), /data-ga="answer"/);
  r.unmount();
});

test("the reason stays on the Plan tab too, and without an open question there are no buttons", async () => {
  const r = await page(fake(stuckGoal()), ["tab=plan"]);
  assert.match(words(r.html()), /Two customers say they never got the invoice\./);
  assert.doesNotMatch(r.html(), /data-ga="answer"/);
  r.unmount();
});

test("a countdown reads as what is left, on the page, the small head and the tile, and never as of 0", async () => {
  const f = fake(get());
  const s = await snap(f);
  assert.equal(s.objectives[0]!.bold, "7 unpaid invoices left");
  for (const [view, start] of [["goal", []], ["goal", ["tab=plan"]], ["tile", []]] as const) {
    const r = await rig(view, [...start], "light", provider(f), "gol_1");
    assert.match(words(r.html()), /\b7 (unpaid invoices )?left/, `${view} ${start.join()}`);
    assert.doesNotMatch(words(r.html()), /of 0\b/);
    assert.match(r.html(), /aria-label="13 of 20 done"/);
    r.unmount();
  }
});

test("a countdown that is over, reached or with no number yet does not invent one", async () => {
  const done = await snap(fake(get({ status: "done", endedAt: NOW, progress: { value: 0, target: 0, start: 20 } })));
  assert.equal(done.objectives[0]!.bold, "0 unpaid invoices left");
  assert.match(done.pace, /The number is reached\./);
  const unread = await snap(fake(get({ progress: { target: 0 } })));
  assert.doesNotMatch(unread.objectives[0]!.bold + unread.objectives[0]!.rest, /left|of 0/);
});

test("the history of a countdown says what is left, not of 0", async () => {
  const g = get({}, { activity: [{ at: NOW - 3_600_000, kind: "checkin", text: "Check-in: 7 of 0 unpaid invoices." }, { at: NOW - DAY, kind: "checkin", text: "Check-in: 9 of 0 unpaid invoices." }] });
  const a = (await provider(fake(g)).get("goal.activity", { id: "gol_1" })) as Activity;
  const r = await page(fake(g), ["tab=activity"]);
  assert.deepEqual(a.down, { target: 0 });
  assert.doesNotMatch(words(r.html()), /of 0\b/);
  assert.match(words(r.html()), /2 fewer/);
  r.unmount();
});

test("a number that goes down to more than nothing says where it came from", async () => {
  const r = await page(fake(get({ finish: { kind: "number", line: "Cost per lead under $40", target: 40, unit: "$", direction: "down" }, progress: { value: 52, target: 40, start: 71 } })));
  assert.match(words(r.html()), /\$52 was \$71/);
  assert.doesNotMatch(words(r.html()), /52 of 40/);
  r.unmount();
});

test("a draft shows its steps before Start", async () => {
  const g = get({ status: "draft", mayControl: true }, { draftPlan: [{ key: "a", title: "List every <subscription>", assigned: { kind: "agent", id: "agt_mira" }, doneMeans: ["Each one has a price"] }, { key: "b", title: "Cancel the unused ones", assigned: { kind: "person", id: "usr_me" } }] });
  const r = await page(fake(g));
  const html = r.html();
  const text = words(html);
  assert.match(text, /List every &lt;subscription&gt;/);
  assert.match(text, /Mira/);
  assert.match(text, /Each one has a price/);
  assert.match(text, /Cancel the unused ones You/);
  assert.ok(html.indexOf("Cancel the unused ones") < html.indexOf(`data-ga="start"`), "the steps come before Start");
  r.unmount();
  const none = await page(fake(get({ status: "draft", mayControl: true }, { draftPlan: [] }), {}), ["tab=plan"]);
  assert.match(words(none.html()), /No steps are written yet\./);
  assert.doesNotMatch(words(none.html()), /Work, and when each is done/);
  none.unmount();
});

test("the first page shows your own open work and says when it is late", async () => {
  const tasks = [
    { taskId: "tsk_me", title: "Check the prices on every page", state: "todo", assigned: { kind: "person", id: "usr_me" }, blocked: false },
    { taskId: "tsk_done", title: "Old one of mine", state: "done", assigned: { kind: "person", id: "usr_me" }, blocked: false },
    { taskId: "tsk_a", title: "Agent work", state: "doing", assigned: { kind: "agent", id: "agt_mira" }, blocked: false },
  ];
  const r = await page(fake(get({}, { tasks }), { due: { tsk_me: Date.UTC(2020, 0, 1) } }));
  const yours = /<section class="g-yours">[\s\S]*?<\/section>/.exec(r.html())?.[0] ?? "";
  assert.match(words(yours), /Yours Check the prices on every page Late/);
  assert.doesNotMatch(yours, /Old one of mine|Agent work/);
  await r.press("mine", "tsk_me");
  assert.match(r.html(), /class="g-pc on"/);
  r.unmount();
});
