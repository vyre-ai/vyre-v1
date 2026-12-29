// The words and the work: a reply is drawn with its formatting while it is written, the steps stand in the work view and not in the chat, and a finished reply says how long it worked.
import test from "node:test";
import assert from "node:assert/strict";
import { createLive } from "./turns.ts";
import { workedFor, workedHead, workedView } from "./work.ts";
import { dockView, workPanel } from "./dock.ts";
import { runOf } from "./runs.ts";
import { maps, messageOf } from "./live.ts";
import type { LiveNow } from "./queries.ts";
import { listView, type RoomState } from "./view.ts";
import { findAll, textOf, type VNode } from "./vnode.ts";

const cls = (v: VNode, c: string): VNode[] => findAll(v, (n) => String(n.cls ?? "").split(" ").includes(c));

const look = { name: "Mira", face: { tag: "span", cls: "face", children: [] } as unknown as VNode, colour: "#78C6EC", mayStop: true };
const view = (live: LiveNow | null): VNode => workPanel(runOf(live as LiveNow, look, 0));
const above = (live: LiveNow | null): VNode => dockView([runOf(live as LiveNow, look, 0)], null) as VNode;
const listed = (v: VNode): VNode[] => findAll(v, (n) => n.tag === "li");
const chat = (live: LiveNow, faces: string[] = ["mira"]): VNode[] =>
  cls(listView({ me: "usr_anna", people: new Map([["mira", { id: "mira", name: "Mira", agent: true }]]), threads: [], openNotes: {}, view: { thread: { id: "th_1", faces }, messages: [], live } } as unknown as RoomState), "live");

function follow() {
  const lines: (LiveNow | null)[] = [];
  let arrived: () => void = () => {};
  const live = createLive(() => "Mira", (l) => lines.push(l), () => new Promise<void>((ok) => (arrived = ok)), () => 0);
  const push = (f: object): void => live.frame({ turnId: "t1", ...f }, "th_1");
  return { lines, push, saved: async () => (live.saved([{ id: "m1" }]), arrived(), await new Promise<void>((ok) => setImmediate(ok))), now: () => lines[lines.length - 1] ?? null };
}

test("the words are formatted while they are still being written", () => {
  const f = follow();
  f.push({ type: "start", agentId: "mira" });
  f.push({ type: "text", text: "The **price** is:\n\n- 29 a seat" });
  const row = chat(f.now() as LiveNow)[0] as VNode;
  assert.equal(findAll(row, (v) => v.tag === "strong").length, 1);
  assert.equal(listed(row).length, 1);
  assert.doesNotMatch(textOf(row), /\*\*/);
});

test("what it is doing stands above the box and not in the chat, and the view lists every step", () => {
  const f = follow();
  f.push({ type: "start", agentId: "mira" });
  f.push({ type: "step", steps: [{ id: "a", name: "Read", state: "done", detail: "plan.md" }, { id: "b", name: "web_search", state: "live" }] });
  const live = f.now() as LiveNow;
  assert.equal(chat(live).length, 0, "no row in the chat before there are words");
  assert.equal(textOf(cls(above(live), "wk-now")[0] as VNode), "Searching the web");
  assert.equal((cls(above(live), "wk-open")[0] as VNode).act, "work-open");
  assert.deepEqual(listed(view(live)).map(textOf), ["Reading plan.md", "Searching the web"]);
});

test("a reply that just ended stays on the page until the saved message is in", async () => {
  const f = follow();
  f.push({ type: "start", agentId: "mira" });
  f.push({ type: "text", text: "Done." });
  f.push({ type: "end", messageId: "m1" });
  assert.equal(f.now()?.words, "Done.");
  await f.saved();
  assert.equal(f.now(), null);
});

test("a finished reply says how long it worked, and opens to what each step did", () => {
  const m = messageOf({ messageId: "m1", threadSeq: 1, createdAt: 1, kind: "agent", body: "Here.", author: { kind: "agent", id: "agt_mira" }, blocks: [
    { id: "c", type: "tool_call", v: 1, state: "done", data: { id: "1", name: "Read", detail: "plan.md" } },
    { id: "r", type: "tool_result", v: 1, state: "done", data: { id: "1", ok: true, secs: 250 } },
  ] } as unknown as Parameters<typeof messageOf>[0]);
  assert.ok(m.k === "m" && m.work);
  const shut = workedView(m.id, m.work, false);
  assert.equal(textOf(shut), "Worked 4 min");
  assert.match(textOf(workedView(m.id, m.work, true)), /Reading plan\.md.*Done in 4m\./);
  assert.equal(workedFor(14), "Worked 14 sec");
  assert.equal(workedFor(4320), "Worked 1 h 12 min");
});

test("quick work keeps no empty line above the answer: its button sits by the name, its steps open under it", () => {
  const work = { secs: 4, steps: [{ title: "Reading plan.md", did: "Done in 4s." }] };
  assert.equal(workedView("m1", work, false), null, "nothing between the name and the words");
  const head = workedHead("m1", work, false);
  assert.ok(head);
  assert.equal(textOf(head), "Worked 4 sec");
  assert.match(textOf(workedView("m1", work, true)!), /Reading plan\.md/);
  assert.equal(workedHead("m2", { secs: 250, steps: [] }, false), null, "long work keeps its own line");
});

test("a step that failed is said in words", () => {
  const f = follow();
  f.push({ type: "start", agentId: "mira" });
  f.push({ type: "step", steps: [{ id: "a", name: "Read", state: "done", detail: "plan.md" }, { id: "b", name: "web_search", state: "failed" }] });
  assert.deepEqual(listed(view(f.now())).map((v) => textOf(v).includes("Failed")), [false, true]);
});

test("the reply being written carries a name when the chat has more than one agent, and none when it has one", () => {
  const live = { by: "mira", text: "", words: "Here is what I found." } as unknown as LiveNow;
  const named = (faces: string[]): string[] => findAll(chat(live, faces)[0] as VNode, (v) => v.tag === "b").map(textOf);
  assert.deepEqual(named(["mira"]), []);
  assert.deepEqual(named(["mira", "noah"]), ["Mira"]);
});

test("while it works, the server\x27s own sentence is shown as it is, with what it touched", () => {
  const f = follow();
  f.push({ type: "start", agentId: "mira" });
  f.push({ type: "step", steps: [{ id: "a", name: "Bash", state: "done", say: "Ran the tests: 3 passing", more: "npm test", detail: "npm test" }, { id: "b", name: "Read", state: "live", say: "Reading plan.md", detail: "docs/plan.md" }] });
  assert.equal(textOf(cls(above(f.now()), "wk-now")[0] as VNode), "Reading plan.md");
  assert.deepEqual(listed(view(f.now())).map((v) => findAll(v, (n) => n.tag === "span" || n.tag === "small").map(textOf)), [["Ran the tests: 3 passing", "npm test"], ["Reading plan.md"]]);
});

test("a step that was cut off is said in words", () => {
  const f = follow();
  f.push({ type: "start", agentId: "mira" });
  f.push({ type: "step", steps: [{ id: "a", name: "Bash", state: "stopped", say: "Running a command" }] });
  assert.equal(cls(view(f.now()), "stopped").length, 1);
  assert.match(textOf(listed(view(f.now()))[0] as VNode), /Stopped/);
});

test("after a reload the saved steps read as they did: the server's sentence, what it touched, how it ended", () => {
  const m = messageOf({ messageId: "m1", threadSeq: 1, createdAt: 1, kind: "agent", body: "Here.", author: { kind: "agent", id: "agt_mira" }, blocks: [
    { id: "c", type: "tool_call", v: 1, state: "done", data: { id: "1", name: "Bash" } },
    { id: "r", type: "tool_result", v: 1, state: "done", data: { id: "1", ok: true, secs: 40 } },
  ], steps: [
    { id: "1", say: "Ran the tests: 3 passing", more: "npm test", state: "done", kind: "tool", ms: 40000 },
    { id: "2", say: "Read a page", state: "failed", kind: "tool", ms: 200 },
    { id: "3", say: "Running a command", state: "stopped", kind: "tool" },
  ] } as unknown as Parameters<typeof messageOf>[0]);
  assert.ok(m.k === "m" && m.work);
  assert.equal(workedFor(m.work.secs), "Worked 40 sec");
  assert.deepEqual(m.work.steps, [
    { title: "Ran the tests: 3 passing", did: "npm test. Done in 40s." },
    { title: "Read a page", did: "It did not work.", failed: true },
    { title: "Running a command", did: "Stopped." },
  ]);
});

test("what a person wrote while it worked is a stop, in its place by time, live and after a reload", () => {
  const lines: (LiveNow | null)[] = [];
  const live = createLive(() => "Mira", (l) => lines.push(l), () => Promise.resolve(), () => 0, (id) => (id === "usr_me" ? "You" : ""));
  const push = (f: object): void => live.frame({ turnId: "t1", ...f }, "th_1");
  live.saved([{ id: "asked", by: "usr_me", text: "Price the trip", ts: 5 }]);
  push({ type: "start", agentId: "mira" });
  push({ type: "step", steps: [{ id: "a", name: "Read", state: "done", say: "Read the plan", at: 10 }, { id: "b", name: "Bash", state: "live", say: "Running a command", at: 30 }] });
  live.saved([{ id: "asked", by: "usr_me", text: "Price the trip", ts: 5 }, { id: "n", by: "usr_me", text: "Count one year", ts: 20 }, { id: "o", by: "agt_rook", text: "Me too", ts: 21 }]);
  const now = lines[lines.length - 1] as LiveNow;
  const list = listed(view(now));
  assert.deepEqual(list.map(textOf), ["Read the plan", "You: Count one year", "Running a command"]);
  assert.match(String(list[1]?.cls), /wk-you/);
  assert.equal(textOf(cls(above(now), "wk-now")[0] as VNode), "Running a command", "the line keeps to the agent\x27s own step");

  const reply = { messageId: "r", threadSeq: 3, createdAt: 50, kind: "agent", body: "Done.", author: { kind: "agent", id: "agt_mira" }, blocks: [
    { id: "c", type: "tool_call", v: 1, state: "done", data: { id: "1", name: "Read" } },
  ], steps: [{ id: "1", say: "Read the plan", state: "done", kind: "tool", at: 10 }, { id: "2", say: "Ran a command", state: "done", kind: "tool", at: 30 }] };
  const said = (messageId: string, createdAt: number, body: string) => ({ messageId, threadSeq: createdAt, createdAt, kind: "text", body, author: { kind: "person", id: "usr_me" } });
  const older = maps.get?.["room.older"]?.out?.({ messages: [said("asked", 5, "Price the trip"), said("n", 20, "Count one year"), reply] } as never, { thread: "th_1" } as never, undefined as never, undefined as never, undefined as never);
  return Promise.resolve(older).then((v) => {
    const m = (v as { messages: { id: string; work?: Parameters<typeof workedView>[1] }[] }).messages.find((x) => x.id === "r");
    assert.ok(m?.work);
    const list = workedView("r", m.work, true, () => "You") as VNode;
    assert.deepEqual(findAll(list, (v2) => v2.tag === "li").map((v2) => textOf(findAll(v2, (n) => n.tag === "span")[0] as VNode)), ["Read the plan", "You: Count one year", "Ran a command"]);
  });
});

test("a step that stopped to ask someone says it is waiting, live and after a reload, and never reads as done", () => {
  const f = follow();
  f.push({ type: "start", agentId: "mira" });
  f.push({ type: "step", steps: [{ id: "a", name: "Bash", state: "waiting", say: "Running a command" }] });
  assert.match(String(view(f.now()).cls), /waiting/);
  assert.match(textOf(listed(view(f.now()))[0] as VNode), /Waiting/);
  const m = messageOf({ messageId: "m1", threadSeq: 1, createdAt: 1, kind: "agent", body: "May I?", author: { kind: "agent", id: "agt_mira" }, blocks: [
    { id: "c", type: "tool_call", v: 1, state: "done", data: { id: "1", name: "Bash" } },
  ], steps: [{ id: "1", say: "Running a command", state: "waiting", kind: "tool" }] } as unknown as Parameters<typeof messageOf>[0]);
  assert.ok(m.k === "m" && m.work);
  assert.deepEqual(m.work.steps, [{ title: "Running a command", did: "Waiting." }]);
});

test("the AI\x27s thinking words stand in the view, never in the chat; a turn without them looks as before", () => {
  const f = follow();
  f.push({ type: "start", agentId: "mira" });
  assert.equal(cls(view(f.now()), "wk-thought").length, 0);
  f.push({ type: "thinking", text: "The year may be the financial one." });
  assert.equal(chat(f.now() as LiveNow).length, 0);
  assert.doesNotMatch(textOf(above(f.now())), /financial/);
  assert.equal(textOf(cls(view(f.now()), "wk-thought")[0] as VNode), "The year may be the financial one.");
  // words and steps that come after keep them
  f.push({ type: "step", steps: [{ id: "a", name: "Read", state: "live" }] });
  f.push({ type: "text", text: "So far" });
  assert.equal(textOf(cls(view(f.now()), "wk-thought")[0] as VNode), "The year may be the financial one.");
});

test("where nothing is pushed, the line still says the step", () => {
  assert.equal(textOf(cls(above({ by: "mira", text: "Mira is writing: Reading the replies" }), "wk-now")[0] as VNode), "Reading the replies");
  assert.equal(textOf(cls(above({ by: "mira", text: "Mira is writing" }), "wk-now")[0] as VNode), "Thinking");
});
