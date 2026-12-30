// live.ts over a fake capability client: what maps today answers from goals.get, what does not is empty (never the sample), and the actions call the capabilities they should.
import assert from "node:assert/strict";
import test from "node:test";
import { createTestClock } from "../clock.ts";
import { createLiveProvider } from "../provider/live.ts";
import type { LiveClient } from "../provider/types.ts";
import type { Board, GoalSnap, Piece } from "./queries.ts";
import { createMaps, maps, paceLine, piecesOf, snapOf, spendOf } from "./live.ts";
import { face } from "./faces.ts";
import { goalPane, newUi } from "./view.ts";
import { rig, settle } from "./rig.ts";
import type { GoalsGet } from "./live.ts";

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 17, 10, 0);
const goalsGet: GoalsGet = {
  goal: {
    id: "gol_1", title: "Lab 8", finish: { kind: "number", line: "Luma registrations for Lab 8 reach 300 by Friday", target: 300, unit: "registrations", source: { kind: "connection", label: "Luma" } },
    deadline: NOW + 5 * DAY, owner: "usr_me", leadAgentId: "agt_mira", helpers: [{ kind: "agent", id: "agt_sage" }], budget: { spendMicros: 600_000_000 },
    rhythm: { every: "day", at: "17:00" }, zone: "UTC", permissions: [{ act: "send", target: "mail.send", label: "Send email from the Lab template", granted: true }], status: "active",
    progress: { value: 120, target: 300, readAt: NOW }, spentMicros: 212_000_000, createdAt: NOW - 5 * DAY, projectId: "prj_1", threadId: "thr_1",
  },
  tasks: [
    { taskId: "tsk_1", title: "Write the reminder", state: "doing", assigned: { kind: "agent", id: "agt_mira" }, blocked: false, setBy: { kind: "person", id: "usr_me" }, criteria: [{ text: "Sent to every attendee", how: "A count of the table", met: true }, { text: "Nobody emailed twice", met: false }] },
    { taskId: "tsk_2", title: "Check the list", state: "in_review", assigned: { kind: "agent", id: "agt_sage" }, blocked: false },
    { taskId: "tsk_3", title: "Old step", state: "canceled", assigned: { kind: "agent", id: "agt_sage" }, blocked: false },
  ],
  waiting: [
    { taskId: "tsk_9", kind: "ask", title: "Should the reminder name a price?", assigned: { kind: "person", id: "usr_me" }, since: NOW - 3 * 3_600_000 },
    { taskId: "tsk_8", kind: "ask", title: "Sage needs the export", assigned: { kind: "agent", id: "agt_mira" }, since: NOW - DAY },
  ],
  activity: [{ at: NOW - 2 * 3_600_000, kind: "reading", text: "Read 120 of 300", by: "agt_mira" }],
};

function client(calls: { cap: string; input: unknown }[]): LiveClient {
  return {
    async call(cap, input) {
      calls.push({ cap, input });
      if (cap === "goals.get") return goalsGet;
      if (cap === "engine.spend.by_project") return { totalMicros: 150_500_000, byTool: [{ tool: "Instantly", micros: 96_000_000 }, { tool: "Free", micros: 0 }, { tool: "Findymail", micros: 54_500_000 }], byDay: [{ day: "2026-12-16", micros: 71_000_000 }, { day: "2026-12-15", micros: 79_500_000 }], byThread: [{ threadId: "thr_1", micros: 120_000_000 }, { threadId: "thr_77", micros: 30_500_000 }] };
      if (cap === "goals.board.list")
        return {
          zone: "UTC",
          questions: [{ id: "tsk_9", kind: "question", text: "Should the reminder name a price?", by: { kind: "agent", id: "agt_mira" }, at: NOW - 3 * 3_600_000, ask: true, waitingOn: { kind: "person", id: "usr_me" } }],
          decisions: [{ id: "d3", kind: "decision", text: "Every send uses subject line A.", by: { kind: "person", id: "usr_me" }, at: NOW - DAY }],
          facts: [
            { id: "f2", kind: "fact", text: "Dental clinics reply at 9%.", by: { kind: "agent", id: "agt_sage" }, at: NOW - 2 * DAY, evidence: { kind: "ledger", id: "l-reply-kind", note: "19 replies from 240 emails" } },
            { id: "f4", kind: "fact", text: "Gyms reply at 2%.", by: { kind: "person", id: "usr_me" }, at: NOW - 2 * DAY, clash: "f2" },
          ],
        };
      if (cap === "agents.list") return { agents: (input as { teammates?: string }).teammates === "include" ? [{ agentId: "agt_mira", name: "Mira" }, { agentId: "agt_sage", name: "Sage" }] : [] };
      return {};
    },
  };
}

test("the pace is read from the number so far, and says so when there is nothing to go on", () => {
  assert.equal(paceLine(3, 10, NOW - 12 * DAY, NOW, NOW + 50 * DAY, "UTC"), "At this pace, 10 by about 14 January.");
  assert.equal(paceLine(0, 10, NOW - 2 * DAY, NOW, NOW + 50 * DAY, "UTC"), "Nothing counted yet, so there is no pace.");
  assert.equal(paceLine(10, 10, NOW - 2 * DAY, NOW, NOW + 50 * DAY, "UTC"), "The number is reached.");
  assert.equal(paceLine(0, 0, NOW, NOW, NOW, "UTC"), "");
});

test("the snapshot is built from goals.get, with agent names from agents.list", async () => {
  const calls: { cap: string; input: unknown }[] = [];
  const p = createLiveProvider(client(calls), createMaps((c, i) => client(calls).call(c, i)), createTestClock());
  const s = (await p.get("goal.snap", { id: "gol_1" })) as GoalSnap;
  assert.equal(s.sentence, "Luma registrations for Lab 8 reach 300 by Friday");
  assert.equal(s.n, 300);
  assert.equal(s.got, 120);
  assert.equal(s.budget, 600);
  assert.equal(s.spent, 212, "beside a budget: what the budget itself counted, not the project's money");
  assert.equal(s.reportAt, "17:00");
  assert.equal(s.lead, "agt_mira");
  assert.equal(s.names.agt_mira, "Mira");
  assert.equal(s.names.usr_me, "You");
  assert.equal(s.objectives[0]!.bold, "120 of 300 registrations");
  assert.match(s.objectives[0]!.rest, /^, read from Luma\. At this pace, 300 by about 24 December\.$/);
  assert.deepEqual(s.needs, ["You: 1 decision."]);
  assert.deepEqual(s.waiting, ["Sage needs the export, waiting on Mira."]);
  assert.deepEqual(s.now.map((n) => [n.who, n.thread, n.state]), [["agt_mira", "Write the reminder", "working"], ["agt_sage", "Check the list", "needs"]]);
  assert.equal(s.now[0]!.line, "Working on it", "the page writes the name in front, so the line does not repeat it");
  assert.deepEqual([s.allowed, s.held], [['Send an email, to anyone, noted as "Send email from the Lab template"'], []], "what the owner allowed is not called held");
  assert.ok(calls.some((c) => c.cap === "goals.get" && (c.input as { goalId: string }).goalId === "gol_1"));
  assert.deepEqual(p.gaps().map((g) => g.name), []);
});

test("pieces are the tasks of the plan; a withdrawn task is not one", async () => {
  const p = createLiveProvider(client([]), createMaps(), createTestClock());
  const pieces = (await p.get("goal.pieces", { id: "gol_1" })) as Piece[];
  assert.deepEqual(pieces.map((x) => [x.id, x.title, x.owner, x.state]), [["tsk_1", "Write the reminder", "agt_mira", "running"], ["tsk_2", "Check the list", "agt_sage", "needs"]]);
  assert.deepEqual(pieces[0]!.criteria, [{ text: "Sent to every attendee", how: "A count of the table", met: true }, { text: "Nobody emailed twice", how: "", met: false }]);
  assert.equal(pieces[0]!.by, "usr_me", "the criteria were set by the owner");
});

test("the Decisions tab reads goals.board.list: asks first, then decisions and facts with who, when and evidence; notes are empty, not the sample", async () => {
  const p = createLiveProvider(client([]), createMaps(), createTestClock());
  const b = (await p.get("goal.board", { id: "gol_1" })) as Board;
  assert.deepEqual(b.questions.map((q) => [q.id, q.text, q.evidence]), [["tsk_9", "Should the reminder name a price?", "Waiting on a person."]]);
  assert.deepEqual(b.decisions.map((d) => [d.id, d.by, d.at]), [["d3", "usr_me", "Wednesday 16 December 10:00"]]);
  assert.deepEqual(b.facts.map((f) => [f.id, f.ev, f.evId, f.evidence, f.clash]), [["f2", "ledger", "l-reply-kind", "19 replies from 240 emails", undefined], ["f4", "", "", "No record is attached.", "f2"]]);
  assert.deepEqual(await p.get("goal.notes", { id: "gol_1" }), {});
});

test("assign and budget call the capabilities they map to", async () => {
  const calls: { cap: string; input: unknown }[] = [];
  const p = createLiveProvider(client(calls), createMaps(), createTestClock());
  await p.act("goal.assign", { id: "gol_1", piece: "tsk_1", to: "usr_me" });
  await p.act("goal.assign", { id: "gol_1", piece: "tsk_1", to: "agt_mira" });
  await p.act("goal.budget", { id: "gol_1", value: 900 });
  await p.act("goal.board.add", { id: "gol_1", kind: "fact", text: "Gyms reply at 2%." });
  assert.deepEqual(calls[0], { cap: "tasks.assign", input: { taskId: "tsk_1", slot: "assigned", to: { kind: "person", id: "usr_me" } } });
  assert.deepEqual((calls[1]!.input as { to: unknown }).to, { kind: "agent", id: "agt_mira" });
  assert.equal(calls[2]!.cap, "goals.get", "the limits the goal has are read first");
  assert.deepEqual(calls[3], { cap: "goals.update", input: { goalId: "gol_1", budget: { spendMicros: 900_000_000 } } });
  assert.deepEqual(calls[4], { cap: "goals.board.add", input: { goalId: "gol_1", kind: "fact", text: "Gyms reply at 2%." } });
});

test("the money is the project's real spend from the engine: one total, then by tool, by day and by thread, no zero rows", async () => {
  const calls: { cap: string; input: unknown }[] = [];
  const p = createLiveProvider(client(calls), createMaps((c, i) => client(calls).call(c, i)), createTestClock());
  const s = (await p.get("goal.snap", { id: "gol_1" })) as GoalSnap;
  assert.equal(s.spend.total, 150.5, "the engine's total, not the goal's own turns");
  const { budget: _b, ...bare } = goalsGet.goal;
  const free = createLiveProvider({ call: async (c, i) => (c === "goals.get" ? { ...goalsGet, goal: { ...bare, budget: {} } } : client([]).call(c, i)) }, maps, createTestClock());
  assert.equal(((await free.get("goal.snap", { id: "gol_1" })) as GoalSnap).spent, 150.5, "with no budget the project's money is the figure");
  assert.deepEqual(s.spend.byTool, [["Instantly", 96], ["Findymail", 54.5]]);
  assert.deepEqual(s.spend.byDay, [["Wednesday 16 December", 71], ["Tuesday 15 December", 79.5]]);
  assert.deepEqual(s.spend.byThread, [["Goal chat", 120], ["77", 30.5]]);
  assert.deepEqual(calls.find((c) => c.cap === "engine.spend.by_project")!.input, { projectId: "prj_1" });
});

test("with no money answer the goal keeps its own spend, and nothing is shown at zero", async () => {
  const p = createLiveProvider({ call: async (c, i) => { if (c === "engine.spend.by_project") throw new Error("no answer"); return client([]).call(c, i); } }, maps, createTestClock());
  const s = (await p.get("goal.snap", { id: "gol_1" })) as GoalSnap;
  assert.equal(s.spent, 212);
  assert.deepEqual(s.spend.byTool, []);
});

/** The goal page over a server that holds one draft; `start` answers the press. */
async function draftPage(start: () => unknown) {
  const calls: { cap: string; input: unknown }[] = [];
  let status = "draft";
  const base = client(calls);
  const data = createLiveProvider({
    ...base,
    async call(cap, input) {
      if (cap === "goals.get") return { ...goalsGet, goal: { ...goalsGet.goal, status, mayControl: true } };
      const got = await base.call(cap, input);
      if (cap !== "goals.confirm") return got;
      start();
      status = "active";
      return {};
    },
  }, createMaps(base.call), createTestClock(NOW));
  return { r: await rig("goal", [], "light", data), calls };
}

test("a drafted goal says it is a draft and starts when Start is pressed", async () => {
  const { r, calls } = await draftPage(() => undefined);
  assert.match(r.html(), /Drafted on 12 December/);
  assert.match(r.html(), /This is a draft\. Nothing runs yet\./);
  assert.doesNotMatch(r.html(), /Started on/, "it never started");
  assert.doesNotMatch(r.html(), /Mira leads\. Ends on/, "the head of a draft does not read like a running goal");
  await r.press("start");
  assert.deepEqual(calls.filter((c) => c.cap === "goals.confirm").map((c) => c.input), [{ goalId: "calls" }]);
  assert.match(r.html(), /Mira leads\. Ends on 22 December/);
  assert.doesNotMatch(r.html(), /This is a draft|Drafted on/);
  assert.doesNotMatch(r.html(), /data-ga="start"/);
  r.unmount();
});

test("a start that is refused says why, and the goal stays a draft", async () => {
  const { r } = await draftPage(() => {
    throw new Error("Only the owner starts a goal.");
  });
  await r.press("start");
  assert.match(r.html(), /Only the owner starts a goal\./);
  assert.match(r.html(), /data-ga="start"/);
  r.unmount();
});

test("the maps the app itself loads look up the agents' names, once, and again for an agent made since", async () => {
  let team = [{ agentId: "agt_mira", name: "Mira" }];
  let goal: unknown = { ...goalsGet, tasks: goalsGet.tasks.slice(0, 1) };
  let asked = 0;
  const base = client([]);
  const p = createLiveProvider({
    async call(c, i) {
      if (c === "goals.get") return goal;
      if (c !== "agents.list") return base.call(c, i);
      asked++;
      return { agents: team };
    },
  }, maps, createTestClock());
  const names = async () => ((await p.get("goal.snap", { id: "gol_1" })) as { names: Record<string, string> }).names;
  assert.equal((await names())["agt_mira"], "Mira");
  await names();
  assert.equal(asked, 1, "the names are read once, not at every change");
  team = [...team, { agentId: "agt_new", name: "Otto" }];
  goal = { ...goalsGet, tasks: [{ ...goalsGet.tasks[0]!, assigned: { kind: "agent", id: "agt_new" } }] };
  assert.equal((await names())["agt_new"], "Otto");
});

/** Ben's kind of goal: the owner counts the number by hand. `set` answers the press. */
async function countedPage(over: Record<string, unknown> = {}, set: () => void = () => undefined) {
  const calls: { cap: string; input: unknown }[] = [];
  let progress: Record<string, unknown> = { target: 3, error: "waiting for the owner to set the number" };
  const base = client(calls);
  const data = createLiveProvider({
    ...base,
    async call(cap, input) {
      if (cap === "goals.get") return { ...goalsGet, goal: { ...goalsGet.goal, mayControl: true, mayCount: true, finish: { kind: "number", line: "Finish 3 articles", target: 3, unit: "articles", source: { kind: "manual" } }, progress, ...over } };
      const got = await base.call(cap, input);
      if (cap !== "goals.number.set") return got;
      set();
      progress = { target: 3, value: (input as { value: number }).value, readAt: NOW };
      return {};
    },
  }, createMaps(base.call), createTestClock(NOW));
  return { r: await rig("goal", [], "light", data), sent: () => calls.filter((c) => c.cap === "goals.number.set").map((c) => c.input) };
}
const type = (r: Awaited<ReturnType<typeof rig>>, value: string): Promise<void> => {
  const field = { value, dataset: { bud: "number" }, focus: () => undefined, select: () => undefined, setSelectionRange: () => undefined, matches: (s: string) => s === "[data-bud]", closest: () => null };
  r.f.fields["[data-bud]"] = field;
  r.f.fire("keydown", { key: "Enter", target: field });
  return settle();
};

test("a goal the owner counts says no number is set yet, and the owner sets it on the page, zero included", async () => {
  const { r, sent } = await countedPage();
  assert.match(r.html(), /No number set yet/);
  assert.doesNotMatch(r.html(), /could not be read/);
  await r.press("edbud", "number");
  assert.match(r.html(), /<input class="bud" data-bud="number" value=""/);
  await type(r, "0");
  assert.deepEqual(sent(), [{ goalId: "calls", value: 0 }]);
  assert.match(r.html(), /<b>0<\/b><span>of 3 articles/);
  await r.press("edbud", "number");
  await type(r, "2");
  assert.deepEqual(sent()[1], { goalId: "calls", value: 2 });
  assert.match(r.html(), /Counted by hand\.[^]*<b>2<\/b><span>of 3 articles/);
  await r.press("edbud", "number");
  await type(r, "about two");
  assert.equal(sent().length, 2, "words are never sent as a number");
  assert.match(r.html(), /That is not a number\. Type one like 3\./, "and the page says so");
  await r.press("edbud", "number");
  await type(r, "");
  assert.doesNotMatch(r.html(), /not a number/, "leaving it empty changes nothing and is no mistake");
  r.unmount();
});

test("a number that is refused says why", async () => {
  const { r } = await countedPage({}, () => {
    throw new Error("Only the owner sets this number, in Vyre.");
  });
  await r.press("edbud", "number");
  await type(r, "2");
  assert.match(r.html(), /Only the owner sets this number, in Vyre\./);
  r.unmount();
});

test("the number is not offered when a source reads it, when the goal is over, or to anybody but the owner", async () => {
  for (const over of [{ finish: goalsGet.goal.finish }, { status: "done" }, { status: "draft" }, { mayCount: false }]) {
    const { r } = await countedPage(over);
    assert.doesNotMatch(r.html(), /data-ga="edbud" data-k="number"/, JSON.stringify(over));
    r.unmount();
  }
});

test("the money of the AI is called AI, never by its key", () => {
  const s = spendOf({ totalMicros: 3e6, byTool: [{ tool: "model:unknown", micros: 1e6 }, { tool: "Instantly", micros: 5e5 }, { tool: "model:anthropic", micros: 1.5e6 }], byDay: [], byThread: [] }, undefined);
  assert.deepEqual(s.byTool, [["AI", 2.5], ["Instantly", 0.5]]);
});

test("a goal that is over says how and when it ended, and counts no more days", async () => {
  const page = async (status: string): Promise<string> => {
    const base = client([]);
    const over = { ...goalsGet, goal: { ...goalsGet.goal, status, endedAt: NOW - DAY } };
    const call: LiveClient["call"] = async (cap, input) => (cap === "goals.get" ? over : base.call(cap, input));
    return (await rig("goal", [], "light", createLiveProvider({ ...base, call }, createMaps(call), createTestClock(NOW)))).html();
  };
  for (const [status, words] of [["done", "Done on 16 December"], ["missed", "Deadline missed on 16 December"], ["stopped", "Stopped on 16 December"]] as const) {
    const html = await page(status);
    assert.match(html, new RegExp(`Mira led\\. ${words.replace("Deadline missed", "Missed")}\\.`));
    assert.match(html, /<span class="dim">Started on 12 December\.<\/span>/);
    // nobody works for it any longer: a sign beside the work says so, not the same words on every line
    assert.match(html, /role="img" aria-label="Left open"/);
    assert.doesNotMatch(html, />[^<]*left open/i);
    assert.doesNotMatch(html, /working on it|waiting for a review/);
    assert.deepEqual(piecesOf({ ...goalsGet, goal: { ...goalsGet.goal, status } }, () => "Mira").map((p) => [p.status, p.state]), [["Left open", "rests"], ["Left open", "rests"]]);
    assert.doesNotMatch(html, /Day \d+ of|Ends \d|At this pace|leads\./);
  }
  assert.match(await page("active"), /Day 6 of 10\. Ends 22 December\./);
});

const counted = (finish: object, progress: object): GoalsGet => ({ ...goalsGet, goal: { ...goalsGet.goal, finish: finish as GoalsGet["goal"]["finish"], progress } });
const snap = (g: GoalsGet): GoalSnap => snapOf(g, NOW, (k) => k, []);

test("a goal reached by a list counts its conditions, never 0 of 0", () => {
  const s = snap(counted({ kind: "checklist", line: "The site is ready" }, { items: 3, itemsDone: 1 }));
  assert.deepEqual([s.got, s.n, s.unit, s.pace], [1, 3, "conditions met", ""]);
  assert.equal(s.objectives[0]!.bold, "1 of 3 conditions met");
});

test("a goal with neither a number nor a list tells how far its plan is", async () => {
  const none = counted({ kind: "owner", line: "When I say so" }, { tasks: 4, tasksDone: 2 });
  const s = snap(none);
  assert.equal(s.n, 0);
  assert.equal(s.objectives[0]!.bold + s.objectives[0]!.rest, "2 of 4 pieces of the plan done.");
  assert.equal(snap(counted({ kind: "owner", line: "When I say so" }, {})).objectives[0]!.bold, "Nothing is finished yet");
  const base = client([]);
  const data = createLiveProvider({ ...base, call: async (cap, input) => (cap === "goals.get" ? none : base.call(cap, input)) }, createMaps(base.call), createTestClock(NOW));
  const r = await rig("goal", [], "light", data);
  assert.doesNotMatch(r.html().replace(/<[^>]*>/g, " ").replace(/\s+/g, " "), /0 of 0/);
  r.unmount();
});

test("how far a goal got is told once, as one picture, and what the picture cannot say stays in words", async () => {
  const page = async (g: GoalsGet): Promise<string> => {
    const base = client([]);
    const call: LiveClient["call"] = async (cap, input) => (cap === "goals.get" ? g : base.call(cap, input));
    const r = await rig("goal", [], "light", createLiveProvider({ ...base, call }, createMaps(call), createTestClock(NOW)));
    const html = r.html();
    r.unmount();
    return html;
  };
  const list = { kind: "checklist", line: "The site is ready" };
  const missed = counted(list, { items: 7, itemsDone: 0 });
  const over = await page({ ...missed, goal: { ...missed.goal, status: "missed", endedAt: NOW - DAY } });
  assert.equal(over.split("conditions met").length - 1, 1, "the count stands once");
  assert.doesNotMatch(over, /<dt>Progress<\/dt>/);
  assert.match(over, /<div class="g-big over">/);
  const marks = (html: string): number => (/<span class="g-marks"[^>]*>(.*?)<\/span>/.exec(html)?.[1] ?? "").split("<i").length - 1;
  assert.equal(marks(over), 7, "one mark for each condition");
  // where the number was read is not in the picture, so it is still said
  const live = await page(goalsGet);
  assert.match(live, /<dt>Progress<\/dt><dd><p>Read from Luma\.<\/p>/);
  assert.equal(live.split("At this pace").length - 1, 1);
  assert.equal(marks(live), 1, "300 is one bar, not 300 marks");
  assert.match(live, /style="width:40%"/);
  assert.match(await page(counted(goalsGet.goal.finish, { error: "Luma did not answer." })), /The number could not be read: Luma did not answer\./);
});

test("an agent has its drawn face, not a letter", async () => {
  const r = await rig("goal", [], "light", createLiveProvider(client([]), createMaps(client([]).call), createTestClock(NOW)));
  assert.match(r.html(), /<span class="v2-faces vf" data-agent="agt_mira"[^>]*><svg class="vf-svg"/);
  assert.doesNotMatch(r.html(), /data-agent="[^"]*"[^>]*><span class="vf-fb"/);
  r.unmount();
});

test("pressing a thread opens the chat the work was done in, else the goal\u2019s own chat, else the agent, and in a goal that is over its line in the plan", async () => {
  const opens = async (g: GoalsGet, k: string, ga = "thread"): Promise<unknown> => {
    const base = client([]);
    const call: LiveClient["call"] = async (cap, input) => (cap === "goals.get" ? g : base.call(cap, input));
    const r = await rig("goal", [], "light", createLiveProvider({ ...base, call }, createMaps(call), createTestClock(NOW)));
    await r.press(ga, k);
    const o = r.opens.at(-1) ?? /aria-selected="true"[^>]*>([^<]*)/.exec(r.html())?.[1];
    r.unmount();
    return o;
  };
  const own = { ...goalsGet, tasks: [{ ...goalsGet.tasks[0]!, threadId: "thr_work" }] };
  assert.deepEqual(await opens(own, "0"), { kind: "chat", id: "thr_work", title: "Write the reminder" });
  assert.deepEqual(await opens(goalsGet, "0"), { kind: "chat", id: "thr_1", title: "Lab 8" });
  const { threadId: _t, ...bare } = goalsGet.goal;
  assert.deepEqual(await opens({ ...goalsGet, goal: bare }, "agt_mira", "agent"), { kind: "agent", id: "agt_mira" });
  assert.deepEqual(await opens({ ...goalsGet, goal: { ...bare, status: "missed", endedAt: NOW - DAY } }, "0"), "Plan");
});

test("a stopped goal keeps the work the stop cut off, and still hides a step withdrawn before", () => {
  const cut = { taskId: "tsk_4", title: "Cut off", state: "canceled", left: true, threadId: "thr_4", assigned: { kind: "agent" as const, id: "agt_sage" }, blocked: false };
  const g: GoalsGet = { ...goalsGet, goal: { ...goalsGet.goal, status: "stopped", endedAt: NOW }, tasks: [...goalsGet.tasks.filter((t) => t.state === "canceled"), cut] };
  assert.deepEqual(piecesOf(g, (k) => k).map((p) => [p.title, p.status]), [["Cut off", "Left open"]]);
  assert.deepEqual(snap(g).now.map((n) => [n.thread, n.left, n.chat?.id]), [["Cut off", true, "thr_4"]]);
});

test("an agent has the face saved for it from the first drawing of the goal, not one made from its id", async () => {
  const saved = "face-saved-on-team";
  const call = async (cap: string): Promise<unknown> => (cap === "goals.get" ? { ...goalsGet, goal: { ...goalsGet.goal, projectId: undefined, leadAgentId: "agt_faced" } } : cap === "agents.list" ? { agents: [{ agentId: "agt_faced", name: "Mira", face: saved }] } : {});
  const p = createLiveProvider({ call } as LiveClient, createMaps(call), createTestClock());
  await p.get("goal.snap", { id: "gol_1" });
  const drawn = (id: string): string => face(id, 28, "idle", "Mira").replace(/data-agent="[^"]*"/, "");
  assert.notEqual(drawn("agt_other_face"), drawn(saved), "the two ids do not happen to share a face");
  assert.equal(drawn("agt_faced"), drawn(saved));
});

/** The goal page over goals.get as the server answers it, with these standing permissions. */
async function planPage(status: string, permissions: { act?: string; target?: string; label: string; granted?: boolean }[]): Promise<{ html: string; text: string }> {
  const c = client([]);
  const answer: LiveClient = { ...c, call: async (cap, input) => (cap === "goals.get" ? { ...goalsGet, goal: { ...goalsGet.goal, status, permissions, mayControl: true } } : c.call(cap, input)) };
  const snap = (await createLiveProvider(answer, createMaps(), createTestClock()).get("goal.snap", { id: "gol_1" })) as GoalSnap;
  const html = goalPane({ snap, pieces: [], notes: {}, board: { facts: [], decisions: [], questions: [] }, act: null, me: "usr_me", people: {} } as never, { ...newUi(), tab: "plan", open: { "p:approvals": true } });
  return { html, text: html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ") };
}

test("the plan says what the goal does without asking and what it asks first, and never the one for the other", async () => {
  const { text } = await planPage("active", [{ act: "send", target: "mail.send", label: "Send email from the Lab template", granted: true }, { act: "post", target: "*", label: "Post on the Lab page", granted: false }]);
  assert.match(text, /Allowed without asking Send an email, to anyone, noted as .{1,6}Send email from the Lab template.{1,6} Asks first Post anything anywhere, noted as .{1,6}Post on the Lab page/);
  assert.doesNotMatch(text, /Always held/);
});

test("a draft says what Start allows before Start is pressed", async () => {
  const { text } = await planPage("draft", [{ act: "send", target: "mail.send", label: "Send email from the Lab template", granted: false }]);
  assert.match(text, /Nothing runs yet\. No steps are written yet\. Start also allows this without asking: Send an email, to anyone, noted as .{1,6}Send email from the Lab template.{1,6}\. A new address or link still asks you first\. Start/);
  assert.doesNotMatch((await planPage("draft", [])).text, /Start also allows/);
  // the agent's words are not what is allowed
  const lie = (await planPage("draft", [{ act: "send", target: "*", label: "Read the calendar" }])).text;
  assert.match(lie, /without asking: Send anything to anyone, noted as .{1,6}Read the calendar/);
  assert.match(lie, /Allowed once it starts Send anything to anyone/);
});

test("a goal that is over allows nothing, and the plan shows no choice, rule or price that nobody keeps", async () => {
  const over = await planPage("done", [{ act: "send", target: "mail.send", label: "Send email from the Lab template", granted: true }]);
  assert.doesNotMatch(over.text, /Allowed without asking|Asks first|Approvals/);
  const { html, text } = await planPage("active", []);
  assert.doesNotMatch(text, /At milestones|Every step|Only when stuck|0 rules|Claude plan/);
  assert.doesNotMatch(html, /data-ga="check"/);
});

test("a missed goal whose date was moved says the new date and that it is not running", () => {
  const missed = { ...goalsGet.goal, status: "missed" as const, endedAt: NOW - DAY };
  assert.doesNotMatch(snap({ ...goalsGet, goal: { ...missed, deadline: NOW - DAY } }).ended ?? "", /not running/);
  assert.match(snap({ ...goalsGet, goal: { ...missed, deadline: NOW + 9 * DAY } }).ended ?? "", /^Deadline missed on .+\. Its date is now .+, but it is not running$/);
});

test("a report an agent wrote for a person has that agent's face and name, never a second one", () => {
  const g: GoalsGet = { ...goalsGet, activity: [{ at: NOW, kind: "report", text: "Halfway there.", by: "agt_mira>usr_me" }] };
  assert.equal(snap(g).report?.by, "agt_mira");
  assert.equal(snap({ ...g, activity: [{ at: NOW, kind: "report", text: "Halfway there.", by: "svc_goals" }] }).report?.by, "agt_mira", "the server is nobody, so it is the lead's");
});
