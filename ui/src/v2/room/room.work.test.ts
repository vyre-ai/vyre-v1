// The words and the work: a reply is drawn with its formatting while it is written, one line says what is being done and opens to the steps, and a finished reply says how long it worked.
import test from "node:test";
import assert from "node:assert/strict";
import { createLive } from "./turns.ts";
import { liveBody, workedFor, workedHead, workedView } from "./work.ts";
import { messageOf } from "./live.ts";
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
