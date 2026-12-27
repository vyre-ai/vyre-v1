// Answering a waiting question on the phone, on a live Space: what is pressed is what is sent.
import assert from "node:assert/strict";
import test from "node:test";
import { createTestClock } from "../clock.ts";
import { createLiveProvider } from "../provider/index.ts";
import { viewAsk } from "./ask.ts";
import type { AskUi } from "./ask.ts";
import { makeClick } from "./click.ts";
import type { Host } from "./click.ts";
import { maps } from "./live.ts";
import type { Asks, Threads } from "./types.ts";

async function world(kind: string, extra: Record<string, unknown> = {}) {
  const calls: Array<{ cap: string; input: Record<string, unknown> }> = [];
  const answers: Record<string, unknown> = {
    "tasks.needs_you": { items: [{ task: { id: "tsk_1", title: "Send version 3?", kind, ...extra } }], total: 1 },
    "tasks.act": {},
    "tasks.decide": {},
    "goals.get": { goal: { projectId: "prj_1", leadAgentId: "agt_a" } },
    "threads.list_with_state": { threads: Array.from({ length: 100 }, (_, n) => ({ threadId: `th${n}`, title: `Chat ${n}`, agents: [], members: [], createdAt: n, kind: "chat", listed: true, planMode: false })) },
  };
  const call = async (cap: string, input: unknown): Promise<unknown> => {
    calls.push({ cap, input: input as Record<string, unknown> });
    if (!(cap in answers)) throw new Error("no such capability: " + cap);
    return answers[cap];
  };
  const p = createLiveProvider({ call }, maps, createTestClock());
  const asks = (await p.get("phone.asks", {})) as Asks;
  const u: AskUi = { id: "", pick: {}, ev: false, more: false, how: false, say: false, notes: {}, done: "" };
  const done: Array<Promise<unknown>> = [];
  const clock = createTestClock();
  const data = { get: p.get.bind(p), act: (n: string, i: unknown) => { const r = p.act(n, i); done.push(r.then(String, String)); return r; } };
  const press = async (a: string, d: Record<string, string> = {}): Promise<void> => {
    const b = { dataset: { a, id: "tsk_1", ...d } };
    const host = { el: { contains: () => true, querySelector: () => null }, ctx: () => ({ data, onAction: () => undefined, onOpen: () => undefined, later: (ms: number, fn: () => void) => clock.later(ms, fn) }), D: { asks }, u: { ask: u }, undoCancel: {}, render: () => undefined, view: () => "ask", reloadAsks: async () => undefined } as unknown as Host;
    makeClick(host)({ target: { closest: () => b } } as unknown as MouseEvent);
    await Promise.all(done);
    // let what follows the answer (the reload, then the rest before the next press) be set up
    await new Promise((r) => setImmediate(r));
  };
  const sent = () => calls.filter((c) => c.cap === "tasks.act" || c.cap === "tasks.decide");
  return { p, u, asks, press, sent, clock, html: () => viewAsk(asks, u) };
}

test("choosing Deny makes the button say Deny, asks why, and sends a no", async () => {
  const w = await world("approve");
  await w.press("pick", { i: "1" });
  assert.match(w.html(), /class="ak-go"[^>]*>Deny</);
  assert.match(w.html(), /data-in="note"[^>]*Why not/);
  w.u.notes["tsk_1"] = "Too early";
  await w.press("approve");
  assert.deepEqual(w.sent().map((c) => [c.cap, c.input["action"], c.input["note"]]), [["tasks.act", "reject", "Too early"]]);
});

test("Deny with no reason sends none", async () => {
  const w = await world("approve");
  await w.press("pick", { i: "1" });
  await w.press("approve");
  assert.deepEqual([w.sent()[0]!.input["action"], w.sent()[0]!.input["note"]], ["reject", undefined]);
});

test("a work hand-in that is denied is rejected, not approved", async () => {
  const w = await world("work");
  await w.press("pick", { i: "1" });
  await w.press("approve");
  assert.deepEqual(w.sent().map((c) => [c.cap, c.input["verdict"], c.input["reason"]]), [["tasks.decide", "reject", "No reason given"]]);
});

test("Allow allows", async () => {
  const w = await world("approve");
  await w.press("approve");
  assert.equal(w.sent()[0]!.input["action"], "approve");
});

test("a question takes the answer in your own words, and offers no Allow", async () => {
  const w = await world("answer");
  assert.doesNotMatch(w.html(), />Allow</);
  assert.match(w.html(), /data-a="saysend"/);
  w.u.notes["tsk_1"] = "The blue one";
  await w.press("saysend");
  assert.deepEqual([w.sent()[0]!.input["action"], w.sent()[0]!.input["note"]], ["answer", "The blue one"]);
});

test("a held act offers no Reply that could not be sent", async () => {
  const w = await world("approve");
  assert.doesNotMatch(w.html(), /data-a="say"/);
});

test("a question no agent asked has no lone comma, empty bar or suggestion", async () => {
  const w = await world("approve");
  assert.doesNotMatch(w.html(), /ak-by|ak-ev|suggests/);
  assert.doesNotMatch(w.html(), />More<|Why am I seeing this/);
});

test("a project lists its own chats, up to 100", async () => {
  const w = await world("approve");
  const t = (await w.p.get("phone.projectThreads", { id: "gol_1", projectId: "prj_1" })) as Threads;
  assert.equal(t.threads.length, 100);
  assert.equal(t.more, true);
});

test("a project found among the Space's chats asks for as many as the server gives, and says when there are more", async () => {
  const calls: Array<Record<string, unknown>> = [];
  const call = async (_cap: string, input: unknown): Promise<unknown> => {
    calls.push(input as Record<string, unknown>);
    return { threads: [{ threadId: "th1", title: "Call list", agents: [], createdAt: 1, scopeType: "project", scopeId: "gol_1" }], next: "th1" };
  };
  const t = (await createLiveProvider({ call }, maps, createTestClock()).get("phone.threads", { id: "gol_1" })) as Threads;
  assert.equal(calls[0]!["limit"], 500);
  assert.equal(t.more, true);
});

const two = (ids: string[]): Asks => ({ asks: ids.map((id) => ({ id, q: `Question ${id}`, ch: [["Allow"], ["Deny"]], no: 1, by: "", reach: {}, more: [], how: [], ev: "", evS: "" })), total: ids.length }) as unknown as Asks;

test("a second tap right after an answer approves nothing", async () => {
  const w = await world("approve");
  await w.press("approve");
  await w.press("approve");
  assert.equal(w.sent().length, 1);
  assert.match(w.html(), /class="ak-go"[^>]* disabled/);
  w.clock.advance(1000);
  assert.doesNotMatch(w.html(), / disabled/);
  await w.press("approve");
  assert.equal(w.sent().length, 2);
});

test("the question being read stays when a newer one arrives, and says so if it was answered elsewhere", async () => {
  const w = await world("approve");
  const u = { ...w.u, id: "", notes: {} };
  assert.match(viewAsk(two(["a"]), u), /Question a/);
  assert.match(viewAsk(two(["b", "a"]), u), /Question a/);
  const gone = viewAsk(two(["b"]), u);
  assert.doesNotMatch(gone, /Question b|data-a="approve"/);
  assert.match(gone, /already answered/);
  assert.match(gone, /data-a="nextask"/);
});

test("a reason stays with the question it was written for", async () => {
  const w = await world("approve");
  const u = { ...w.u, id: "a", notes: { a: "Too early" }, pick: { a: 1, b: 1 } };
  assert.match(viewAsk(two(["a", "b"]), u), /value="Too early"/);
  u.id = "b";
  assert.doesNotMatch(viewAsk(two(["a", "b"]), u), /Too early/);
});

test("the box whose words are on their way takes no more, and the next question's box does", async () => {
  const w = await world("answer");
  const u = { ...w.u, id: "a", notes: { a: "Small" }, pick: { a: 1, b: 1 }, hold: true, sent: "a" };
  assert.match(viewAsk(two(["a", "b"]), u), /data-in="note" data-id="a"[^>]* readonly/);
  const next = viewAsk(two(["b"]), { ...u, id: "" });
  assert.match(next, /data-in="note" data-id="b"/);
  assert.doesNotMatch(next, / readonly/);
});

/* a question an agent asked with its own answers: the computer shows them to press, so the phone does too */
const QUESTION = {
  threadId: "th_1",
  actions: [{ key: "answer" }, { key: "dismiss" }],
  blocks: [{ type: "question", data: { mode: "single", options: [{ key: "a", label: "Monday", detail: "Before the call" }, { key: "b", label: "Friday" }] } }],
};

test("a question with choices shows them, picks none, and Answer waits for a pick", async () => {
  const w = await world("answer", QUESTION);
  const html = w.html();
  assert.match(html, /Monday[\s\S]*Before the call[\s\S]*Friday/);
  assert.doesNotMatch(html, /aria-pressed="true"/);
  assert.match(html, /class="ak-go"[^>]* disabled[^>]*>Answer</);
  await w.press("approve");
  assert.deepEqual(w.sent(), []);
});

test("pressing a choice and then Answer sends that choice", async () => {
  const w = await world("answer", QUESTION);
  await w.press("pick", { i: "1" });
  assert.doesNotMatch(w.html(), /class="ak-go"[^>]* disabled/);
  await w.press("approve");
  assert.deepEqual(w.sent().map((c) => [c.cap, c.input]), [["tasks.act", { taskId: "tsk_1", action: "answer", answer: { keys: ["b"] } }]]);
});

test("a question with choices can still be put off, or opened in its chat to answer in words", async () => {
  const w = await world("answer", QUESTION);
  assert.match(w.html(), /data-a="askread"[^>]*>Open the chat</);
  await w.press("later");
  assert.deepEqual(w.sent().map((c) => c.input), [{ taskId: "tsk_1", action: "dismiss", note: "Not now" }]);
});

for (const mode of ["multi", "free"])
  test(`a ${mode} question is opened in its chat, and can still be put off from the phone`, async () => {
    const w = await world("answer", { ...QUESTION, blocks: [{ type: "question", data: { mode, ...(mode === "multi" ? { options: [{ key: "a", label: "Monday" }] } : {}) } }] });
    assert.match(w.html(), /data-a="askread"[^>]*>Open</);
    await w.press("later");
    assert.deepEqual(w.sent().map((c) => c.input), [{ taskId: "tsk_1", action: "dismiss", note: "Not now" }]);
  });
