// An erase while a turn runs (review of v2-engine, finding 4): an edit or a delete of a chat message erases the conversation's stored log. The turn that was running keeps going in memory, but its
// next save is refused, it stops at its step boundary with a plain line, and the next send builds from the chat as it now reads. Nothing it knew is written back.
import test from "node:test";
import assert from "node:assert/strict";
import { createLoopSession } from "../src/engine/loop.ts";
import { createKeyPort } from "../src/engine/ports/key.ts";
import { createMemoryStore, logKey } from "../src/engine/store.ts";
import { keyWire } from "../src/engine/testing/fake-model.ts";
import type { FakeStep } from "../src/engine/testing/fake-model.ts";
import { anthropic } from "../src/drivers/api/anthropic.ts";
import { authorize, fakeClock, fakeFetch, msg, quiet, spec, turnInput, MODELS } from "../src/drivers/api/testing.ts";
import type { DriverEvent } from "../src/turn-engine/types.ts";

const LOOK: FakeStep = { text: ["Looking."], calls: [{ id: "call_1", name: "records_list", input: { type: "lead" } }], inputTokens: 50, outputTokens: 5 };
const MORE: FakeStep = { text: ["More."], calls: [{ id: "call_2", name: "records_list", input: { type: "deal" } }], inputTokens: 50, outputTokens: 5 };
const DONE: FakeStep = { text: ["Done."], inputTokens: 50, outputTokens: 2 };

test("an erase between two steps: the turn stops at the boundary with a line, writes nothing after the erase, and the next send builds from the chat", async () => {
  const store = createMemoryStore();
  const script = [LOOK, MORE, DONE];
  const f = fakeFetch((_r, n) => keyWire("anthropic", script[n] ?? DONE));
  const clock = fakeClock();
  const port = createKeyPort({ adapter: anthropic, account: { ref: "#Key" }, base: anthropic.defaultBase, fetch: f.fetch, authorize, clock });
  const session = createLoopSession(port, { context: () => quiet(), now: () => clock.now(), store }, spec(MODELS.anthropic));
  const key = logKey(spec(MODELS.anthropic));
  const events: DriverEvent[] = [];
  let waits = 0;
  for await (const e of session.send(turnInput(MODELS.anthropic, [msg(1, "dana", "My code is ZEBRA7. Look at the leads.")]))) {
    events.push(e);
    if (e.type === "tool_wait") {
      waits += 1;
      // the first step is saved by now; the person edits their message while the second step's tool runs, and that step's save is the one that is refused
      if (waits === 2) store.erase(key);
      session.sendToolResult(waits === 1 ? "call_1" : "call_2", { ok: true, content: waits === 1 ? "leads" : "deals ZEBRA7" });
    }
  }
  assert.equal(f.requests.length, 2, "the second step ran; the third did not");
  assert.ok(events.some((e) => e.type === "block" && (e as { payload?: { code?: string } }).payload?.code === "log_changed"), "the person is told why it stopped");
  assert.equal(events.at(-1)?.type, "done");
  assert.equal(JSON.stringify([...store.rows.values()]).includes("deals ZEBRA7"), false, "what the turn read after the erase was not written back");
  assert.equal(store.rows.size, 0, "nothing at all was written back: the log is as the erase left it");
  // the person's edited message: the next send starts from the chat
  const second = [msg(1, "dana", "My code is changed. Look at the leads.")];
  for await (const _ of session.send(turnInput(MODELS.anthropic, second))) void _;
  const body = JSON.stringify(f.requests.at(-1)?.body);
  assert.ok(body.includes("My code is changed.") && !body.includes("ZEBRA7"), "the old words are not in the next request");
  assert.equal(session.stats().logs.rebuilt.none, 2);
});

test("a turn that nobody erased saves as it always did", async () => {
  const store = createMemoryStore();
  const f = fakeFetch((_r, n) => keyWire("anthropic", n === 0 ? LOOK : DONE));
  const clock = fakeClock();
  const port = createKeyPort({ adapter: anthropic, account: { ref: "#Key" }, base: anthropic.defaultBase, fetch: f.fetch, authorize, clock });
  const session = createLoopSession(port, { context: () => quiet(), now: () => clock.now(), store }, spec(MODELS.anthropic));
  for await (const e of session.send(turnInput(MODELS.anthropic))) if (e.type === "tool_wait") session.sendToolResult("call_1", { ok: true, content: "leads" });
  assert.equal([...store.rows.values()][0]?.length, 4);
});

function open1(store = createMemoryStore(), extra: Record<string, unknown> = {}) {
  const f = fakeFetch(() => keyWire("anthropic", DONE));
  const clock = fakeClock();
  const port = createKeyPort({ adapter: anthropic, account: { ref: "#Key" }, base: anthropic.defaultBase, fetch: f.fetch, authorize, clock });
  const session = createLoopSession(port, { context: () => quiet(), now: () => clock.now(), store, ...extra }, spec(MODELS.anthropic));
  return { session, requests: f.requests, store };
}

test("the generation is the one taken with the history: an erase between the history and the log read is seen, and the turn writes nothing", async () => {
  const { session, store } = open1();
  const key = logKey(spec(MODELS.anthropic));
  const taken = store.generation!(key); // the turn engine reads it with the history
  store.erase(key); // the message is deleted right after
  const events: DriverEvent[] = [];
  for await (const e of session.send({ ...turnInput(MODELS.anthropic, [msg(1, "dana", "My code is ZEBRA7.")]), generation: taken as number })) events.push(e);
  assert.ok(events.some((e) => e.type === "block" && (e as { payload?: { code?: string } }).payload?.code === "log_changed"));
  assert.equal(store.rows.size, 0, "nothing of the old history was written into the new log");
});

test("a person's Compact is stopped by an erase that lands while the summary is being made", async () => {
  const store = createMemoryStore();
  let release: () => void = () => undefined;
  const held = new Promise<void>((r) => (release = r));
  const { session } = open1(store, { summarize: async () => (await held, "a summary with ZEBRA7") });
  const key = logKey(spec(MODELS.anthropic));
  const history = [msg(1, "dana", "first"), msg(2, "intake", "ok", "agent"), msg(3, "dana", "My code is ZEBRA7.")];
  const run = (async () => {
    const out: DriverEvent[] = [];
    for await (const e of session.send({ ...turnInput(MODELS.anthropic, history), trigger: null, compact: { keep: "" } })) out.push(e);
    return out;
  })();
  await new Promise((r) => setTimeout(r, 5));
  store.erase(key); // the message is deleted while the summarizer works
  release();
  const out = await run;
  assert.equal((out.at(-1) as { code?: string }).code, "engine.compact_failed", "the compact says so, plainly");
  assert.equal(JSON.stringify([...store.rows.values()]).includes("ZEBRA7"), false, "the summary of the old words was not written");
});

test("a log whose erase count cannot be read is not written to: the turn goes on from the chat and saves nothing", async () => {
  const store = createMemoryStore();
  const broken = { ...store, generation: () => { throw new Error("the database is busy"); }, append: store.append, load: store.load };
  const { session } = open1(broken as never);
  const events: DriverEvent[] = [];
  for await (const e of session.send(turnInput(MODELS.anthropic))) events.push(e);
  assert.equal(events.at(-1)?.type, "done", "the turn still answers");
  assert.equal(store.rows.size, 0, "and writes nothing it cannot guard");
  assert.ok(!events.some((e) => e.type === "block" && (e as { payload?: { code?: string } }).payload?.code === "log_changed"), "it does not call that an erase");
});
