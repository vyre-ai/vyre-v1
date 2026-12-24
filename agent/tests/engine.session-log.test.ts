// A key session keeps a log of its own (agent/src/engine/store.ts, team/v1/DESIGN-one-engine.md parts 3 and 8): every step, tool calls and results included, appended as it finishes. A new
// session for the same chat, agent and person (a server restart) goes on from that log and adds only the chat messages after it, on every key port. A log the chat does not agree
// with is not used; a step cut off by Stop keeps its words and loses the unanswered calls.
import test from "node:test";
import assert from "node:assert/strict";
import { createLoopSession } from "../src/engine/loop.ts";
import type { LoopSession } from "../src/engine/loop.ts";
import { createKeyPort } from "../src/engine/ports/key.ts";
import { createMemoryStore, settle } from "../src/engine/store.ts";
import type { SessionStore } from "../src/engine/store.ts";
import { keyWire } from "../src/engine/testing/fake-model.ts";
import type { FakeStep, KeyWire } from "../src/engine/testing/fake-model.ts";
import { anthropic } from "../src/drivers/api/anthropic.ts";
import { google } from "../src/drivers/api/google.ts";
import { openai } from "../src/drivers/api/openai.ts";
import {
  authorize,
  ctx,
  fakeClock,
  fakeFetch,
  gate,
  msg,
  spec,
  turnInput,
  MODELS,
} from "../src/drivers/api/testing.ts";
import type { Recorded, Script } from "../src/drivers/api/testing.ts";
import type { ProviderAdapter } from "../src/drivers/api/types.ts";
import type { DriverEvent, StoredMessage } from "../src/turn-engine/types.ts";

const PORTS: ReadonlyArray<{ wire: KeyWire; adapter: ProviderAdapter; model: string }> = [
  { wire: "anthropic", adapter: anthropic, model: MODELS.anthropic },
  { wire: "openai", adapter: openai, model: MODELS.openai },
  { wire: "google", adapter: google, model: MODELS.google },
];

/** One session as a fresh process would open it: its own port and fetch, and only the store in common with any session before it. */
function open(
  p: (typeof PORTS)[number],
  store: SessionStore | undefined,
  answer: (req: Recorded, n: number) => Script | Promise<Script>,
): { session: LoopSession; requests: Recorded[] } {
  const f = fakeFetch(answer);
  const clock = fakeClock();
  const port = createKeyPort({
    adapter: p.adapter,
    account: { ref: "#Team_Key" },
    base: p.adapter.defaultBase,
    fetch: f.fetch,
    authorize,
    clock,
  });
  const session = createLoopSession(
    port,
    { context: () => ctx(), now: () => clock.now(), ...(store ? { store } : {}) },
    spec(p.model),
  );
  return { session, requests: f.requests };
}

async function run(
  session: LoopSession,
  model: string,
  history: StoredMessage[],
  onEvent: (e: DriverEvent, s: LoopSession) => void = (e, s) => {
    if (e.type === "tool_wait") s.sendToolResult("call_1", { ok: true, content: "Rivera Holdings; Acme Ltd" });
  },
): Promise<DriverEvent[]> {
  const out: DriverEvent[] = [];
  for await (const e of session.send(turnInput(model, history))) {
    out.push(e);
    onEvent(e, session);
  }
  return out;
}

const LOOK: FakeStep = {
  text: ["Let me look."],
  calls: [{ id: "call_1", name: "records_list", input: { type: "lead", limit: 2 } }],
  inputTokens: 120,
  outputTokens: 30,
};
const ANSWER: FakeStep = { text: ["You have two new leads."], inputTokens: 180, outputTokens: 12 };
const NEXT: FakeStep = { text: ["Drafting it now."], inputTokens: 220, outputTokens: 8 };

const ASK = msg(1, "dana", "Who are my newest leads?");
/** What the chat holds after the first turn: the agent's reply as one message, as the engine posts it. */
const REPLY = msg(2, "intake", "Let me look.You have two new leads.", "agent");
const FOLLOW = msg(3, "dana", "Email the first one.");

const count = (hay: string, needle: string): number => hay.split(needle).length - 1;

test("a session opened after a restart goes on from the stored log: the earlier tool call and its result reach the model, on every key port", async () => {
  for (const p of PORTS) {
    const store = createMemoryStore();
    const first = open(p, store, (_r, n) => keyWire(p.wire, n === 0 ? LOOK : ANSWER));
    const got = await run(first.session, p.model, [ASK]);
    assert.equal(got.at(-1)?.type, "done", p.wire);
    assert.equal(store.rows.size, 1, `${p.wire}: one log for the chat, agent and person`);

    // the server restarts: nothing of the first session is left but the store
    const second = open(p, store, () => keyWire(p.wire, NEXT));
    const after = await run(second.session, p.model, [ASK, REPLY, FOLLOW]);
    assert.equal(after.at(-1)?.type, "done", p.wire);
    assert.equal(second.requests.length, 1, p.wire);
    const body = JSON.stringify(second.requests[0]?.body);
    assert.ok(
      body.includes("Rivera Holdings; Acme Ltd"),
      `${p.wire}: the tool result of the first turn is in the conversation`,
    );
    assert.match(body, /lead\\*"/, `${p.wire}: and so is the call that asked for it (its input)`);
    assert.equal(count(body, "Who are my newest leads?"), 1, `${p.wire}: the first ask is sent once`);
    assert.equal(count(body, "Email the first one."), 1, `${p.wire}: the new message is added once`);
    assert.equal(count(body, "You have two new leads."), 1, `${p.wire}: the reply is not repeated from the chat`);
  }
});

test("without a store the same turn is built from the chat and the earlier tool result is not there (what the log adds)", async () => {
  for (const p of PORTS) {
    const second = open(p, undefined, () => keyWire(p.wire, NEXT));
    await run(second.session, p.model, [ASK, REPLY, FOLLOW]);
    const body = JSON.stringify(second.requests[0]?.body);
    assert.ok(!body.includes("Rivera Holdings; Acme Ltd"), p.wire);
    assert.ok(body.includes("Email the first one."), p.wire);
  }
});

test("a restart in the middle of a turn: the step that finished is in the log, and the turn goes on without asking for the tool again, on every key port", async () => {
  for (const p of PORTS) {
    const store = createMemoryStore();
    const hold = gate();
    const first = open(p, store, (_r, n) => (n === 0 ? keyWire(p.wire, LOOK) : { body: hold.body }));
    const it = first.session.send(turnInput(p.model, [ASK]))[Symbol.asyncIterator]();
    for (let r = await it.next(); !r.done; r = await it.next())
      if (r.value.type === "tool_wait") {
        first.session.sendToolResult("call_1", { ok: true, content: "Rivera Holdings; Acme Ltd" });
        break;
      }
    // the loop goes on: the result is logged and the second step goes out, and stays unanswered: the process is gone before it ends
    const left = it.next();
    while (first.requests.length < 2) await new Promise((r) => setImmediate(r));

    const second = open(p, store, () => keyWire(p.wire, ANSWER));
    const got = await run(second.session, p.model, [ASK]);
    assert.equal(got.at(-1)?.type, "done", p.wire);
    assert.ok(!got.some((e) => e.type === "tool_call"), `${p.wire}: no tool is called again`);
    const body = JSON.stringify(second.requests[0]?.body);
    assert.ok(body.includes("Rivera Holdings; Acme Ltd"), `${p.wire}: the result from before the restart is sent`);
    assert.equal(count(body, "Who are my newest leads?"), 1, p.wire);
    await first.session.cancel();
    await left;
  }
});

test("a log the chat does not agree with (a reply of the agent it never said) is not used: the turn is built from the chat", async () => {
  for (const p of PORTS) {
    const store = createMemoryStore();
    const first = open(p, store, (_r, n) => keyWire(p.wire, n === 0 ? LOOK : ANSWER));
    await run(first.session, p.model, [ASK]);
    const elsewhere = msg(2, "intake", "I looked on another account and found three.", "agent");
    const second = open(p, store, () => keyWire(p.wire, NEXT));
    await run(second.session, p.model, [ASK, elsewhere, FOLLOW]);
    const body = JSON.stringify(second.requests[0]?.body);
    assert.ok(body.includes("I looked on another account and found three."), p.wire);
    assert.ok(!body.includes("Rivera Holdings; Acme Ltd"), `${p.wire}: the log was set aside`);
  }
});

test("Stop while a tool runs: the log keeps the words and drops the unanswered call, so the next step is one every provider takes", async () => {
  for (const p of PORTS) {
    const store = createMemoryStore();
    const first = open(p, store, () => keyWire(p.wire, LOOK));
    const got = await run(first.session, p.model, [ASK], (e, s) => {
      if (e.type === "tool_wait") void s.cancel();
    });
    assert.ok(!got.some((e) => e.type === "done"), p.wire);
    const second = open(p, store, () => keyWire(p.wire, NEXT));
    await run(second.session, p.model, [ASK, msg(2, "intake", "Let me look.", "agent"), FOLLOW]);
    const body = JSON.stringify(second.requests[0]?.body);
    assert.ok(body.includes("Let me look."), `${p.wire}: what the person saw stays`);
    assert.ok(!body.includes("call_1"), `${p.wire}: the call with no result is not sent`);
    assert.ok(body.includes("Email the first one."), p.wire);
  }
});

test("the log is append-only: each finished step adds only its own rows, and the next send adds only what came after, on every key port", async () => {
  for (const p of PORTS) {
    const store = createMemoryStore();
    const first = open(p, store, (_r, n) => keyWire(p.wire, n === 0 ? LOOK : ANSWER));
    await run(first.session, p.model, [ASK]);
    // the ask with the step that called a tool and its result, then the answer
    assert.deepEqual(
      store.written.map((w) => w.rows),
      [3, 1],
      p.wire,
    );
    const second = open(p, store, () => keyWire(p.wire, NEXT));
    await run(second.session, p.model, [ASK, REPLY, FOLLOW]);
    // the new message and the reply to it; nothing written before is written again
    assert.deepEqual(
      store.written.map((w) => w.rows),
      [3, 1, 2],
      p.wire,
    );
    const total = [...store.rows.values()].reduce((n, r) => n + r.length, 0);
    assert.equal(total, 6, `${p.wire}: every row was written once`);
  }
});

test("settle keeps whole steps and drops a step's calls when any result is missing", () => {
  const call = { id: "a", name: "records_list", input: {} };
  assert.deepEqual(
    settle([
      { role: "user", text: "hi" },
      { role: "assistant", text: "", calls: [call] },
      { role: "tool", callId: "a", name: "records_list", content: "x", ok: true },
      { role: "assistant", text: "half", calls: [{ ...call, id: "b" }] },
    ]),
    [
      { role: "user", text: "hi" },
      { role: "assistant", text: "", calls: [call] },
      { role: "tool", callId: "a", name: "records_list", content: "x", ok: true },
      { role: "assistant", text: "half", calls: [] },
    ],
  );
  assert.deepEqual(settle([{ role: "tool", callId: "z", name: "n", content: "", ok: true }]), []);
});

test("a server that stops halfway through an answer: the half is not in the log, so the next try answers from the question", async () => {
  const p = PORTS[0]!;
  const store = createMemoryStore();
  const first = open(p, store, () => keyWire(p.wire, NEXT));
  await run(first.session, p.model, [ASK], (e, s) => {
    if (e.type === "text") void s.close();
  });
  const second = open(p, store, () => keyWire(p.wire, ANSWER));
  const out = await run(second.session, p.model, [ASK]);
  assert.ok(!JSON.stringify(second.requests[0]!.body).includes("Drafting it now."));
  assert.equal(out.at(-1)?.type, "done");
});
