/* The pick itself, called directly: what it reads and who it asks as. */
import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "../fixtures/harness.ts";
import { scriptedProvider } from "../../../agent/src/turn-engine/scripted-session.ts";
import { pickWho } from "../pick-who.ts";

const CHAT = "thr_team";
const DANA = "usr_dana";
const BOOKS = "agt_books";
const DOCS = "agt_docs";
const INFO: Record<string, { name: string; role: string }> = { [BOOKS]: { name: "Books", role: "use me for invoices" }, [DOCS]: { name: "Docs", role: "use me for contracts" } };

// pickWho alone: the bridge turns outsiders away before it, and the chat fake above cannot tell the writers reads from the engines calls.
function alone(o: { outsider?: boolean } = {}) {
  const h = harness();
  h.runtime({ openSession: scriptedProvider({ script: [] }).openSession, schedule: () => () => {} }); // makes the tables
  const read: string[] = [];
  const called: string[] = [];
  const asks = new Map<string, Promise<void>>();
  const done = pickWho({
    db: h.ctx.db,
    now: 1,
    async read(cap) {
      read.push(cap);
      if (cap === "threads.get")
        return { thread: { threadId: CHAT, kind: "chat", starter: DANA, pickWhoAnswers: true, agents: [{ agentId: DOCS, mode: "listen" }, { agentId: BOOKS, mode: "listen" }] } };
      if (cap === "agents.get") return { agent: INFO[DOCS] };
      return {};
    },
    async call(cap) {
      called.push(cap);
      return { accounts: [] };
    },
    complete: async () => ({ text: "1" }),
    warn: () => {},
    event: { author: { kind: "person", id: DANA }, typed: true },
    messageId: "msg_1",
    threadId: CHAT,
    writer: DANA,
    outsider: o.outsider,
    mentions: [],
    text: "Can someone check the lease?",
    filled: false,
    minutes: async () => undefined,
    engineLead: false,
    asks,
    closed: () => false,
  });
  return { done, read, called, asks };
}

test("the pick itself never reads an outsider\x27s words", async () => {
  const out = alone({ outsider: true });
  assert.equal(await out.done, null);
  assert.deepEqual([out.read, out.called], [[], []]);
  assert.equal(await alone().done, "picking", "the same words from a member do ask");
});

test("which agents are offered is asked as the writer, never as the engine", async () => {
  const s = alone();
  await s.done;
  await Promise.all(s.asks.values());
  assert.equal(s.read.filter((c) => c === "agents.get").length, 2);
  assert.ok(!s.called.includes("agents.get"));
});
