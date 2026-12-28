// The prototype's click-through checks for the ledger, on the sample provider.
import test from "node:test";
import assert from "node:assert/strict";
import { FakeEl, flush } from "./fakedom.ts";
import { mount } from "./index.ts";
import type { LedgerPage, TaskView } from "./queries.ts";
import { createSampleData } from "./sample.ts";
import type { Surface, SurfaceAction, SurfaceCtx, SurfaceTarget } from "../surface.ts";

type Rig = { el: FakeEl; s: Surface; opened: SurfaceTarget[]; actions: SurfaceAction[] };
async function rig(view: string, start: string[] = [], id?: string, data = createSampleData()): Promise<Rig> {
  const el = new FakeEl();
  const opened: SurfaceTarget[] = [], actions: SurfaceAction[] = [];
  const ctx: SurfaceCtx = { view, ...(id ? { id } : {}), theme: "light", now: () => 0, later: () => () => {}, start, data, onAction: (a) => { actions.push(a); }, onOpen: (t) => { opened.push(t); } };
  const s = mount(el as unknown as HTMLElement, ctx);
  await flush();
  return { el, s, opened, actions };
}
const press = async (r: Rig, la: string, k: string, extra: Record<string, string> = {}) => { r.el.pressData({ la, k, ...extra }); await flush(); };

test("the day's line is computed from the tasks, grouped by day, with the checks and the changes at the foot", async () => {
  const { el } = await rig("ledger");
  assert.match(el.text, /Today: 212 calls across 9 tasks\. 204 worked, 6 failed and were tried again, 2 undone\./);
  assert.match(el.text, /Today Check 94 new emails/);
  assert.match(el.text, /Earlier this week Send version 2 to 120 clinics/);
  assert.match(el.text, /Find 85 dental clinics/);
  assert.match(el.text, /52 calls/);
  assert.match(el.text, /How we know Checks nobody has to ask for/);
  assert.ok(el.classList.contains("v2-ledger") && el.classList.contains("v-ledger"));
});

test("a task row opens that task; names open agents and goals", async () => {
  const r = await rig("ledger");
  await press(r, "open", "t4", { kind: "ledger" });
  assert.deepEqual(r.opened.at(-1), { kind: "ledger", id: "t4" });
  await press(r, "les", "bounce");
  assert.deepEqual(r.opened.at(-1), { kind: "learn", id: "bounce" });
  const t = await rig("task", [], "v2");
  await press(t, "open", "mira", { kind: "agent" });
  assert.deepEqual(t.opened.at(-1), { kind: "agent", id: "mira" });
  await press(t, "open", "calls", { kind: "goal" });
  assert.deepEqual(t.opened.at(-1), { kind: "goal", id: "calls" });
  await press(t, "open", "all", { kind: "ledger" });
  assert.deepEqual(t.opened.at(-1), { kind: "ledger", id: "all" });
});

test("the checks nobody asked for open to their rows", async () => {
  const r = await rig("ledger");
  assert.doesNotMatch(r.el.text, /Picked at random/);
  await press(r, "chk", "sample");
  assert.match(r.el.text, /Otto read 40 of this week’s 612 answers\. 39 were right\./);
  assert.match(r.el.text, /How Picked at random from Monday to Friday/);
  assert.match(r.el.text, /Skill change None\. One miss is not a pattern\./);
  await press(r, "chk", "sample");
  assert.doesNotMatch(r.el.text, /Picked at random/);
  assert.match((await rig("ledger", ["restore"])).el.text, /Tables All 8 found/);
  assert.match((await rig("ledger", ["reported"])).el.text, /Reported by Sam Ortiz/);
});

test("finding how something went before: what happened, and what the agent takes from it", async () => {
  const r = await rig("ledger");
  assert.equal(r.s.say!("add leads"), true);
  await flush();
  assert.match(r.el.text, /How “add leads” went before 3 past entries/);
  assert.match(r.el.text, /Add 60 leads: refused, 3 were already in the campaign Instantly Failed Tue 9 Dec/);
  assert.match(r.el.text, /What the agent takes from it Check for duplicates before adding leads\. Held 4 times\./);
  assert.match(r.el.text, /This is what an agent sees before it acts\./);
  await press(r, "open", "v2", { kind: "ledger" });
  assert.deepEqual(r.opened.at(-1), { kind: "ledger", id: "v2" });
  r.s.say!("zzzz");
  await flush();
  assert.match(r.el.text, /Nothing like that in the ledger yet\. The agent goes ahead, and writes the first entry\./);
  assert.match((await rig("ledger", ["find=send emails"])).el.text, /Never send from an inbox that is still warming up\./);
  assert.equal((await rig("task", [], "v2")).s.say!("add leads"), false);
  assert.equal(r.s.hint!(), "Find how something went");
});

test("the long task: outcome, tally, four steps with their acts, what came back later", async () => {
  const { el } = await rig("task", [], "v2");
  assert.match(el.text, /Send version 2 to 120 clinics/);
  assert.match(el.text, /Tuesday 9 December/);
  assert.match(el.text, /How it turned out, as of today 7 replies, 1 call booked\. Nothing sent back\./);
  assert.match(el.text, /14 calls: 13 worked, 1 failed and was tried again/);
  for (const s of ["Choose the clinics", "Get the email ready", "Load the campaign", "Send"]) assert.ok(el.text.includes(s), s);
  assert.match(el.text, /Choose the clinics 2 acts/);
  assert.match(el.text, /Get the email ready 1 act /);
  assert.match(el.text, /Load the campaign 5 acts/);
  assert.match(el.text, /Read 12 things: the Leads table and 11 emails/);
  assert.match(el.text, /Add 60 leads: refused, 3 were already in the campaign Instantly Failed 09:33/);
  assert.match(el.text, /What came back later Wed 5 replies\. Thu 2 more replies, 1 call booked with Coastline Dental\. Nobody sent anything back\./);
});

test("Checked 3 past runs first folds open to the three lessons it took", async () => {
  const r = await rig("task", [], "v2");
  assert.ok(!r.el.innerHTML.includes("l-past on"));
  await press(r, "past", "v2");
  assert.ok(r.el.innerHTML.includes("l-past on"));
  assert.match(r.el.text, /It looked up how this kind of work went before/);
  assert.match(r.el.text, /Batches over 100 get refused\. Send 60 at a time\. Held 5 times/);
  assert.match((await rig("task", ["open=past"], "v2")).el.text, /Skip addresses Findymail marks risky\. Held 6 times/);
});

test("an act opens to seven fields, and the contradiction says so", async () => {
  const r = await rig("task", [], "v2");
  await press(r, "act", "fail");
  const t = r.el.text;
  for (const s of ["Intent", "Inputs", "Authorization", "Results", "Verification", "Cost", "Skills"]) assert.ok(t.includes(s), s);
  assert.match(t, /Get version 2 to the first 60 clinics/);
  assert.match(t, /Verification Contradicted by the result/);
  assert.doesNotMatch(t, /Checked: Contradicted/);
  assert.match(t, /Applied: send 60 at a time\./);
  assert.match(t, /Gave rise to: check for duplicates before adding leads \(now held\)\./);
  assert.match(t, /Since then, Otto read it on Tuesday 9 December and Jordan on Wednesday 10 December\./);
  await press(r, "les", "bounce");
  assert.deepEqual(r.opened.at(-1), { kind: "learn", id: "bounce" });
  await press(r, "act", "fail");
  assert.doesNotMatch(r.el.text, /Authorization/);
});

test("verification says one word; reads are one quiet line that opens to the list", async () => {
  const r = await rig("task", ["open=send", "open=add60", "open=reads1", "open=test"], "v2");
  assert.match(r.el.text, /Verification Confirmed: 7 replies and a booked call came back by Thursday/);
  assert.match(r.el.text, /Verification Checked: Read the campaign back, 60 there/);
  assert.match(r.el.text, /Verification Confirmed: It arrived in Jordan’s inbox in 2 minutes/);
  assert.match(r.el.text, /Applied: send 60 at a time and check for duplicates before adding leads\./);
  assert.match(r.el.text, /The Leads table, 318 verified addresses/);
  assert.match((await rig("task", ["seen"], "v2")).el.text, /Priya on Wednesday 10 December at 09:15, and Jordan this morning\./);
});

test("a task drawn as a short list says how many calls are shown, and an undone call says so", async () => {
  const r = await rig("task", [], "t4");
  assert.match(r.el.text, /Send today’s 38 emails/);
  assert.match(r.el.text, /How it turned out 38 sent\. 1 taken back\./);
  assert.match(r.el.text, /47 calls: 44 worked, 2 failed and were tried again, 1 undone\. The first 3 are shown\./);
  assert.match(r.el.text, /Sent one to a risky address: Bounced, taken back Instantly Undone 10:20/);
  assert.doesNotMatch(r.el.text, /acts/);
  assert.match(r.el.text, /Book 10 demo calls/);
  assert.match((await rig("task", [], "t7")).el.text, /Price watch/);
});

test("the start tokens: retired, fold, lesson, renamed", async () => {
  const n = await rig("ledger", ["renamed"]);
  assert.match(n.el.text, /Mira, now Ava/);
  assert.match(n.el.text, /Write version 3 of the email Ava /);
  assert.match((await rig("task", ["renamed"], "v2")).el.text, /Mira, now Ava/);
});

test("text from data is set as text, never as markup", async () => {
  const base = createSampleData();
  const evil = '<img src=x onerror="alert(1)">';
  const data: SurfaceCtx["data"] = {
    ...base,
    get: async (q, i) => {
      const out = (await base.get(q, i)) as LedgerPage & TaskView;
      if (q === "ledger.page") return { ...out, tasks: out.tasks.map((t) => ({ ...t, title: evil, goal: evil, who: { ...t.who, name: evil } })), checks: out.checks.map((c) => ({ ...c, line: evil })) };
      if (q === "ledger.task") return { ...out, title: evil, outcome: evil, steps: out.steps.map((s) => ({ ...s, title: evil, rows: s.rows.map((r) => (r.t === "call" ? { ...r, what: evil, result: evil } : r)) })), acts: Object.fromEntries(Object.entries(out.acts).map(([k, a]) => [k, { ...a, intent: evil, inputs: evil }])) };
      return out;
    },
  };
  for (const [view, start] of [["ledger", []], ["task", ["open=fail", "open=pick"]]] as const) {
    const r = await rig(view, [...start], "v2", data);
    assert.ok(!r.el.innerHTML.includes("<img"), view);
    assert.ok(r.el.innerHTML.includes("&lt;img"), view);
  }
});

test("two mounts never share state; unmount lets go", async () => {
  const a = await rig("ledger"), b = await rig("ledger");
  await press(a, "chk", "sample");
  assert.match(a.el.text, /Picked at random/);
  assert.doesNotMatch(b.el.text, /Picked at random/);
  await press(a, "retire", "c1");
  assert.match(a.el.text, /check for duplicates before adding leads\. [^.]*, Fri 12 Dec\. Retired\./);
  assert.match(b.el.text, /check for duplicates before adding leads\. [^.]*, Fri 12 Dec\. Held\./);
  a.s.unmount();
  assert.equal(a.el.listeners("click"), 0);
  assert.equal(a.el.innerHTML, "");
});

test("skill and connector changes sit at the foot, open that item, and can be retired and restored", async () => {
  const r = await rig("ledger");
  assert.match(r.el.text, /Skills and connectors Lines agents added, and what became of them/);
  assert.match(r.el.text, /Sage added a line: check for duplicates before adding leads\. Check a list before a send, Fri 12 Dec\. Held\./);
  assert.match(r.el.text, /Testing\./);
  await press(r, "les", "bounce");
  assert.deepEqual(r.opened.at(-1), { kind: "learn", id: "bounce" });
  await press(r, "restore", "c4");
  assert.doesNotMatch(r.el.text, /trust valid on catch-all domains\. [^.]*, Thu 4 Dec\. Retired\./);
  assert.ok(r.actions.some((x) => x["type"] === "change-restore"));
  await press(r, "retire", "c1");
  assert.match(r.el.text, /check for duplicates before adding leads\. [^.]*, Fri 12 Dec\. Retired\./);
  assert.ok(r.actions.some((x) => x["type"] === "change-retire"));
});

test("there is no lessons view any more", async () => {
  const r = await rig("lessons");
  assert.ok(r.el.classList.contains("v-task"));
});

test("the exported sample set runs the surface through the sample provider", async () => {
  const { createSampleProvider } = await import("../provider/sample.ts");
  const { sample } = await import("./sample.ts");
  const r = await rig("ledger", [], undefined, createSampleProvider(sample));
  assert.match(r.el.text, /Today: 212 calls across 9 tasks/);
  await press(r, "retire", "c1");
  assert.match(r.el.text, /Fri 12 Dec\. Retired\./);
});

test("a task is named in the window's path, and pressing Activity goes to the whole list", async () => {
  const r = await rig("task", [], "v2");
  const said = r.actions.filter((a) => a.type === "crumbs").at(-1) as unknown as { steps: Array<{ name: string }> };
  assert.equal(said.steps.length, 1);
  assert.ok(r.el.text.includes(said.steps[0]!.name));
  r.s.way!("");
  assert.deepEqual(r.opened.at(-1), { kind: "ledger", id: "all" });
});
