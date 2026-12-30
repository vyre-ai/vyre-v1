// A chat that belongs to a request shows that request, only to the person who may answer it, only while it waits, and only once.
import test from "node:test";
import assert from "node:assert/strict";
import { ownAsk, rememberScope } from "./own-ask.ts";
import { holdView } from "./hold.ts";
import { firstName } from "./view.ts";
import type { CardState } from "./view.ts";
import type { LiveCall } from "../provider/types.ts";
import type { Message } from "./queries.ts";

let n = 0;
const waits = { kind: "approve", source: { kind: "gate", id: "hld_1" }, yourTurn: true, createdAt: 5, createdBy: "usr_me" };
/** The cards of a new chat that belongs to `scope`, whose request reads as `task` (null: this person may not see it). */
async function cards(scope: object, task: object | null, messages: Message[] = []): Promise<(string | undefined)[]> {
  const call = (async (cap: string) => {
    if (cap === "threads.get") return { thread: scope };
    if (cap === "tasks.get" && task) return { task };
    throw Object.assign(new Error("no such request"), { code: "not_found" });
  }) as unknown as LiveCall;
  const own = await ownAsk(call, `th_own_${++n}`, messages);
  return own.map((m) => (m.k === "ask" ? m.task : m.k));
}
const OWN = { scopeType: "task", scopeId: "tsk_1" };

test("the request a chat belongs to stands in it", async () => {
  assert.deepEqual(await cards(OWN, waits), ["tsk_1"]);
});

test("nothing stands there for somebody who may not answer or may not see it, or once it is decided", async () => {
  assert.deepEqual(await cards(OWN, { ...waits, yourTurn: false }), []);
  assert.deepEqual(await cards(OWN, { ...waits, yourTurn: undefined }), []);
  assert.deepEqual(await cards(OWN, null), []);
});

test("work that is no request, and a chat of a project, show no card", async () => {
  assert.deepEqual(await cards(OWN, { ...waits, kind: "work" }), []);
  assert.deepEqual(await cards(OWN, { ...waits, source: { kind: "agent" } }), []);
  assert.deepEqual(await cards({ scopeType: "project", scopeId: "tsk_1" }, waits), []);
});

test("a request a message already shows is not shown twice", async () => {
  const shown = { k: "ask", id: "m1", task: "tsk_1", question: "", what: "", yes: "Allow", no: "Deny", by: "agt_a", day: "", at: "" } as Message;
  assert.deepEqual(await cards(OWN, waits, [shown]), []);
  assert.deepEqual(await cards(OWN, waits, [{ ...shown, task: "tsk_2" } as Message]), ["tsk_1"]);
});

test("a chat whose row was read already is not asked about again", async () => {
  const asked: string[] = [];
  const call = (async (cap: string) => (asked.push(cap), { task: waits, hold: { principal: { kind: "person", id: "usr_me" } } })) as unknown as LiveCall;
  rememberScope({ threadId: "th_listed", scopeType: "project", scopeId: "prj_1" });
  assert.deepEqual(await ownAsk(call, "th_listed", []), []);
  assert.deepEqual(asked, ["tasks.needs_you"], "only what waits in it, never the row");
  asked.length = 0;
  rememberScope({ threadId: "th_question", ...OWN });
  assert.equal((await ownAsk(call, "th_question", [])).length, 1);
  assert.deepEqual(asked.sort(), ["gate.holds.get", "tasks.get", "tasks.needs_you"]);
});

/** Who the card says asks, when the held call reads as `hold` (null: it could not be read). */
async function asker(hold: object | null): Promise<string | undefined> {
  const call = (async (cap: string, input: { holdId?: string }) => {
    if (cap === "threads.get") return { thread: OWN };
    if (cap === "tasks.get") return { task: waits };
    if (cap === "gate.holds.get" && input.holdId === "hld_1" && hold) return { hold };
    throw Object.assign(new Error("no such request"), { code: "not_found" });
  }) as unknown as LiveCall;
  const m = (await ownAsk(call, `th_own_${++n}`, []))[0];
  return m?.k === "ask" ? m.by : undefined;
}

test("the card names who made the call: the agent, or the person whose automation it is", async () => {
  assert.equal(await asker({ principal: { kind: "agent", id: "agt_a" }, actingFor: "usr_me" }), "agt_a");
  assert.equal(await asker({ principal: { kind: "person", id: "usr_me" } }), "usr_me");
  // a call only the person may make runs as the person: the agent that asked is named apart
  assert.equal(await asker({ principal: { kind: "person", id: "usr_me" }, askedBy: { kind: "agent", id: "agt_a" } }), "agt_a");
});

test("a request whose asker cannot be read still shows, and is never said to be your own", async () => {
  assert.equal(await asker(null), "");
  const room: Pick<CardState, "me" | "people"> = { me: "usr_me", people: new Map() };
  const words = { agent: firstName(room as CardState, (await asker(null)) ?? "missing"), nameOf: () => undefined, yours: () => "" };
  const raw = { title: "", summary: "", blocks: [{ type: "approval", data: { cap: "threads.members.add", act: "access", input: {}, wants: "add Ben to #kitchen" } }] };
  assert.equal(holdView(raw, words).question, "Someone wants to add Ben to #kitchen");
});

/** The cards of an ordinary chat in which `rows` were asked, as the server lists them. */
async function askedIn(rows: object[], messages: Message[] = [], shown: string[] = [], scope: object = { scopeType: "project", scopeId: "prj_1" }): Promise<Message[]> {
  const threadId = `th_asked_${++n}`;
  const call = (async (cap: string, input: { askedIn?: string; holdId?: string }) => {
    if (cap === "threads.get") return { thread: scope };
    if (cap === "tasks.get") return { task: waits };
    if (cap === "tasks.needs_you" && input.askedIn === threadId) return { items: rows.map((r) => ({ yourTurn: true, ...r, task: { ...waits, askThreadId: threadId, ...(r as { task: object }).task } })), total: rows.length };
    if (cap === "gate.holds.get") return { hold: { principal: { kind: "agent", id: "agt_a" }, actingFor: "usr_me" } };
    throw Object.assign(new Error("no such request"), { code: "not_found" });
  }) as unknown as LiveCall;
  return ownAsk(call, threadId, messages, shown);
}
const ids = (all: Message[]): (string | undefined)[] => all.map((m) => (m.k === "ask" ? m.task : m.k));

test("what an agent asked in a chat stands there though no message carries it, the oldest first and named by who asks", async () => {
  const all = await askedIn([{ task: { id: "tsk_b", createdAt: 9 } }, { task: { id: "tsk_a", createdAt: 7 } }]);
  assert.deepEqual(ids(all), ["tsk_a", "tsk_b"]);
  assert.equal(all[0]?.k === "ask" ? all[0].by : "", "agt_a");
});

test("what was asked in another chat, waits for somebody else, or is no held act stays out", async () => {
  assert.deepEqual(ids(await askedIn([{ task: { id: "tsk_a", askThreadId: "th_other" } }])), []);
  assert.deepEqual(ids(await askedIn([{ task: { id: "tsk_a", askThreadId: undefined } }])), []);
  assert.deepEqual(ids(await askedIn([{ yourTurn: false, task: { id: "tsk_a" } }])), []);
  assert.deepEqual(ids(await askedIn([{ yourTurn: undefined, task: { id: "tsk_a" } }])), []);
  assert.deepEqual(ids(await askedIn([{ task: { id: "tsk_a", source: { kind: "chat", id: "th_1" } } }])), []);
  assert.deepEqual(ids(await askedIn([{ task: { id: "tsk_a", kind: "work" } }])), []);
});

test("a request that a message, a question or a plan shows already stands there once", async () => {
  const m = { k: "ask", id: "m1", task: "tsk_a", question: "", what: "", yes: "Allow", no: "Deny", by: "agt_a", day: "", at: "" } as Message;
  assert.deepEqual(ids(await askedIn([{ task: { id: "tsk_a" } }], [m])), []);
  assert.deepEqual(ids(await askedIn([{ task: { id: "tsk_a" } }], [], ["tsk_a"])), []);
  assert.deepEqual(ids(await askedIn([{ task: { id: "tsk_1" } }], [], [], OWN)), ["tsk_1"], "the chat's own request, listed too");
});

test("a request that was put away drops off the waiting list and keeps its place by the line that points at it", async () => {
  const line = { k: "line", id: "m1:b1", text: "Asked for an OK", request: "tsk_away", day: "", at: "" } as Message;
  const run = async (task: object) => {
    const call = (async (cap: string) => {
      if (cap === "tasks.needs_you") return { items: [], total: 0 };
      if (cap === "tasks.get") return { task: { ...waits, ...task } };
      return { hold: { principal: { kind: "person", id: "usr_me" } } };
    }) as unknown as LiveCall;
    rememberScope({ threadId: "th_away", scopeType: "project", scopeId: "prj_1" });
    return (await ownAsk(call, "th_away", [line])).map((m) => (m.k === "ask" ? m.task : undefined));
  };
  assert.deepEqual(await run({ snoozedUntil: 99 }), ["tsk_away"]);
  assert.deepEqual(await run({}), [], "a line about a request nobody put away adds no card");
  assert.deepEqual(await run({ snoozedUntil: 99, yourTurn: false }), [], "and only for the person it waits for");
});
