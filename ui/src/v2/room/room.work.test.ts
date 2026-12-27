// The words and the work: a reply is drawn with its formatting while it is written, one line says what is being done and opens to the steps, and a finished reply says how long it worked.
import test from "node:test";
import assert from "node:assert/strict";
import { createLive } from "./turns.ts";
import { liveBody, workedFor, workedHead, workedView } from "./work.ts";
import { maps, messageOf } from "./live.ts";
import type { LiveNow } from "./queries.ts";
import { listView, type RoomState } from "./view.ts";
import { findAll, textOf, type VNode } from "./vnode.ts";

const node = (xs: (VNode | null)[]): VNode => ({ tag: "div", cls: "", children: xs.filter((x) => x !== null) }) as unknown as VNode;
const cls = (v: VNode, c: string): VNode[] => findAll(v, (n) => String(n.cls ?? "").split(" ").includes(c));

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
  const body = node(liveBody(f.now() as LiveNow, false, {}));
  assert.equal(findAll(body, (v) => v.tag === "strong").length, 1);
  assert.equal(findAll(body, (v) => v.tag === "li").length, 1);
  assert.doesNotMatch(textOf(body), /\*\*/);
});

test("one line says the step it is on, and pressing it shows every step", () => {
  const f = follow();
  f.push({ type: "start", agentId: "mira" });
  f.push({ type: "step", steps: [{ id: "a", name: "Read", state: "done", detail: "plan.md" }, { id: "b", name: "web_search", state: "live" }] });
  const live = f.now() as LiveNow;
  const shut = node(liveBody(live, false, {}));
  assert.equal(textOf(cls(shut, "livel")[0] as VNode), "Mira is writing: Searching the web");
  assert.equal(findAll(shut, (v) => v.tag === "li").length, 0);
  const press = cls(shut, "livel")[0] as VNode;
  assert.equal(press.act, "note");
  assert.deepEqual(findAll(node(liveBody(live, true, {})), (v) => v.tag === "li").map(textOf), ["Reading plan.md", "Searching the web"]);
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

test("with steps, the face walks the line: one stop for each step, and one plain sentence under it", () => {
  const f = follow();
  f.push({ type: "start", agentId: "mira" });
  const walker = { face: { tag: "span", cls: "face", children: [] } as unknown as VNode, colour: "#78C6EC" };
  assert.equal(cls(node(liveBody(f.now() as LiveNow, false, {}, false, walker)), "run").length, 0, "nothing walks before there is a step");
  f.push({ type: "step", steps: [{ id: "a", name: "Read", state: "done", detail: "plan.md" }, { id: "b", name: "web_search", state: "live" }] });
  const body = node(liveBody(f.now() as LiveNow, false, {}, false, walker));
  assert.deepEqual(findAll(body, (v) => v.cls?.startsWith("run ") === true)[0]?.vars, { "--walk": "#78C6EC" }, "the line is the agent's own colour");
  assert.equal(cls(body, "stop").length, 2);
  assert.equal(cls(body, "face").length, 1);
  assert.equal(textOf(cls(body, "livel")[0] as VNode), "Searching the web");
  assert.equal((cls(body, "livel")[0] as VNode).act, "note");
  // between two steps it still says where it is, and a step that failed is marked on the line
  f.push({ type: "step", steps: [{ id: "a", name: "Read", state: "done", detail: "plan.md" }, { id: "b", name: "web_search", state: "failed" }] });
  const after = node(liveBody(f.now() as LiveNow, false, {}, false, walker));
  assert.equal(textOf(cls(after, "livel")[0] as VNode), "Searching the web");
  assert.equal(cls(after, "failed").length, 1);
});

test("a screen reader hears nothing of the stops, and the list says in words which step failed", () => {
  const f = follow();
  f.push({ type: "start", agentId: "mira" });
  f.push({ type: "step", steps: [{ id: "a", name: "Read", state: "done", detail: "plan.md" }, { id: "b", name: "web_search", state: "failed" }] });
  const body = node(liveBody(f.now() as LiveNow, true, {}, false, { face: { tag: "span", cls: "face", children: [] } as unknown as VNode, colour: "#78C6EC" }));
  assert.deepEqual(cls(body, "stop").map((v) => v.attrs?.["aria-hidden"]), ["true", "true"]);
  assert.deepEqual(findAll(body, (v) => v.tag === "li").map((v) => textOf(v).includes("Failed")), [false, true]);
});

test("the walking line carries a name when the chat has more than one agent, and none when it has one", () => {
  const live = { by: "mira", text: "", words: "", steps: [{ id: "a", label: "Reading", state: "live" }], now: "Reading" };
  const named = (faces: string[]): string[] => {
    const s = { me: "usr_anna", people: new Map([["mira", { id: "mira", name: "Mira", agent: true }]]), threads: [], openNotes: {}, view: { thread: { id: "th_1", faces }, messages: [], live } } as unknown as RoomState;
    const row = cls(listView(s), "live")[0] as VNode;
    return findAll(row, (v) => v.tag === "b").map(textOf);
  };
  assert.deepEqual(named(["mira"]), []);
  assert.deepEqual(named(["mira", "noah"]), ["Mira"]);
});

const walker = { face: { tag: "span", cls: "face", children: [] } as unknown as VNode, colour: "#78C6EC" };

test("while it works, the server's own sentence is shown as it is, with what it touched when opened", () => {
  const f = follow();
  f.push({ type: "start", agentId: "mira" });
  f.push({ type: "step", steps: [{ id: "a", name: "Bash", state: "done", say: "Ran the tests: 3 passing", more: "npm test", detail: "npm test" }, { id: "b", name: "Read", state: "live", say: "Reading plan.md", detail: "docs/plan.md" }] });
  const body = node(liveBody(f.now() as LiveNow, true, {}, false, walker));
  assert.equal(textOf(cls(body, "livel")[0] as VNode), "Reading plan.md");
  assert.deepEqual(findAll(body, (v) => v.tag === "li").map((v) => findAll(v, (n) => n.tag === "span" || n.tag === "small").map(textOf)), [["Ran the tests: 3 passing", "npm test"], ["Reading plan.md"]]);
});

test("a step that was cut off is marked on the line and said in words", () => {
  const f = follow();
  f.push({ type: "start", agentId: "mira" });
  f.push({ type: "step", steps: [{ id: "a", name: "Bash", state: "stopped", say: "Running a command" }] });
  const body = node(liveBody(f.now() as LiveNow, true, {}, false, walker));
  assert.equal(cls(body, "stopped").length, 2, "its stop and its line in the list");
  assert.match(textOf(findAll(body, (v) => v.tag === "li")[0] as VNode), /Stopped/);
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
    { title: "Read a page", did: "It did not work." },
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
  const body = node(liveBody(now, true, {}, false, walker));
  assert.deepEqual(findAll(body, (v) => v.tag === "li").map((v) => textOf(v)), ["Read the plan", "You: Count one year", "Running a command"]);
  assert.equal(cls(body, "you").length, 2, "its stop and its line in the list");
  assert.equal(textOf(cls(body, "livel")[0] as VNode), "Running a command", "the sentence under the face stays the agent\x27s step");

  const reply = { messageId: "r", threadSeq: 3, createdAt: 50, kind: "agent", body: "Done.", author: { kind: "agent", id: "agt_mira" }, blocks: [
    { id: "c", type: "tool_call", v: 1, state: "done", data: { id: "1", name: "Read" } },
  ], steps: [{ id: "1", say: "Read the plan", state: "done", kind: "tool", at: 10 }, { id: "2", say: "Ran a command", state: "done", kind: "tool", at: 30 }] };
  const said = (messageId: string, createdAt: number, body: string) => ({ messageId, threadSeq: createdAt, createdAt, kind: "text", body, author: { kind: "person", id: "usr_me" } });
  const view = maps.get?.["room.older"]?.out?.({ messages: [said("asked", 5, "Price the trip"), said("n", 20, "Count one year"), reply] } as never, { thread: "th_1" } as never, undefined as never, undefined as never, undefined as never);
  return Promise.resolve(view).then((v) => {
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
  const body = node(liveBody(f.now() as LiveNow, true, {}, false, walker));
  assert.equal(cls(body, "waiting").length, 2, "its stop and its line in the list");
  assert.match(textOf(findAll(body, (v) => v.tag === "li")[0] as VNode), /Waiting/);
  const m = messageOf({ messageId: "m1", threadSeq: 1, createdAt: 1, kind: "agent", body: "May I?", author: { kind: "agent", id: "agt_mira" }, blocks: [
    { id: "c", type: "tool_call", v: 1, state: "done", data: { id: "1", name: "Bash" } },
  ], steps: [{ id: "1", say: "Running a command", state: "waiting", kind: "tool" }] } as unknown as Parameters<typeof messageOf>[0]);
  assert.ok(m.k === "m" && m.work);
  assert.deepEqual(m.work.steps, [{ title: "Running a command", did: "Waiting." }]);
});

test("the AI\x27s thinking words show when the line is opened, and only then; a turn without them looks as before", () => {
  const f = follow();
  f.push({ type: "start", agentId: "mira" });
  assert.equal(findAll(node(liveBody(f.now() as LiveNow, true, {})), (v) => v.act === "note").length, 0, "nothing to press while there is nothing to open");
  f.push({ type: "thinking", text: "The year may be the financial one." });
  const shut = node(liveBody(f.now() as LiveNow, false, {}));
  assert.doesNotMatch(textOf(shut), /financial/);
  assert.equal((cls(shut, "livel")[0] as VNode).act, "note", "with no step yet, the writing line opens to them");
  assert.match(textOf(node(liveBody(f.now() as LiveNow, true, {}))), /The year may be the financial one\./);
  // words and steps that come after keep them
  f.push({ type: "step", steps: [{ id: "a", name: "Read", state: "live" }] });
  f.push({ type: "text", text: "So far" });
  const walked = node(liveBody(f.now() as LiveNow, true, {}, false, walker));
  assert.equal(textOf(cls(walked, "thought")[0] as VNode), "The year may be the financial one.");
  assert.equal(cls(node(liveBody(f.now() as LiveNow, false, {}, false, walker)), "thought").length, 0);
});
