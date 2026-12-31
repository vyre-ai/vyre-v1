// A finished turn says what a person\x27s own request changed, by name only, so the same work done again can be noticed (journal.ts didOf).
import test from "node:test";
import assert from "node:assert/strict";
import { createTurnEngine, scriptedProvider, toolRunnerFrom } from "../src/turn-engine/index.ts";
import type { DriverEvent, EngineAgent, OpenThread } from "../src/turn-engine/index.ts";

const person = { kind: "person" as const, id: "dana" };
const agents = (): EngineAgent[] => [{ id: "intake", mode: "lead" }];
const thread = (): OpenThread => ({ id: "T", kind: "chat", starter: "dana", agents: agents() });
const call = (id: string, name: string): DriverEvent => ({ type: "tool_call", id, name, input: { to: "pat@example.com" } });
const safety = (n: string): "read" | "unsafe" => (n.startsWith("read_") ? "read" : "unsafe");

function engine(script: DriverEvent[], held?: string) {
  const p = scriptedProvider({ script: (input) => (input.resumed ? [{ type: "text", text: "Sent." }, { type: "done" }] : [...script, { type: "done" }]) });
  const e = createTurnEngine({
    holder: "host:d",
    openSession: p.openSession,
    toolSafety: safety,
    callTool: toolRunnerFrom(async (c) =>
      c.name === held ? { kind: "held", result: { ok: false, content: { held: true } }, taskId: "tsk_1", runId: "run_1" } : { kind: "result", result: { ok: true, content: {} } },
    ),
  });
  e.openThread(thread());
  return e;
}
const did = (e: ReturnType<typeof engine>): unknown[] => e.events("T").flatMap((x) => (x.type === "turn.completed" ? [x.did] : []));

test("what a person asked for and what it changed: names in order, without reads, notes or repeats", async () => {
  const e = engine([call("1", "read_invoices"), call("2", "invoice_create"), call("3", "mail_send"), call("4", "mail_send"), call("5", "memory_save")]);
  e.receive({ threadId: "T", author: person, body: "bill Pat" });
  await e.idle("T");
  assert.deepEqual(did(e), [["invoice_create", "mail_send"]]);
});

test("a turn that only looked things up says nothing", async () => {
  const e = engine([call("1", "read_invoices")]);
  e.receive({ threadId: "T", author: person, body: "what is open?" });
  await e.idle("T");
  assert.deepEqual(did(e), [undefined]);
});

test("work another agent asked for is not a person\x27s work", async () => {
  const e = engine([call("1", "invoice_create")]);
  e.receive({ threadId: "T", author: { kind: "agent", id: "docs" }, body: "@intake bill Pat" });
  await e.idle("T");
  assert.ok(!did(e).some((d) => d !== undefined));
});

test("work that stopped for a yes is counted whole once it has run", async () => {
  const e = engine([call("1", "invoice_create"), call("2", "mail_send")], "mail_send");
  e.receive({ threadId: "T", author: person, body: "bill Pat" });
  await e.idle("T");
  e.resume("tsk_1", { approved: true, result: { ok: true, content: { sent: true } } });
  await e.idle("T");
  assert.deepEqual(did(e), [["invoice_create", "mail_send"]]);
});

test("a second yes in the same piece of work keeps what came before the first", async () => {
  let n = 0;
  const p = scriptedProvider({ script: (input) => (input.resumed ? (n++ === 0 ? [call("3", "file_send"), { type: "done" }] : [{ type: "text", text: "Done." }, { type: "done" }]) : [call("1", "invoice_create"), call("2", "mail_send"), { type: "done" }]) });
  const e = createTurnEngine({
    holder: "host:d",
    openSession: p.openSession,
    toolSafety: safety,
    callTool: toolRunnerFrom(async (c) =>
      c.name === "invoice_create" ? { kind: "result", result: { ok: true, content: {} } } : { kind: "held", result: { ok: false, content: { held: true } }, taskId: `tsk_${c.name}`, runId: `run_${c.name}` },
    ),
  });
  e.openThread(thread());
  e.receive({ threadId: "T", author: person, body: "bill Pat and send the file" });
  await e.idle("T");
  e.resume("tsk_mail_send", { approved: true });
  await e.idle("T");
  e.resume("tsk_file_send", { approved: false });
  await e.idle("T");
  assert.deepEqual(did(e).filter(Boolean), [["invoice_create", "mail_send"]]);
});

// each of these would let something other than the person own request make them an offer
test("a routine, a helper, an agent writing for them, and another person line are not their own work", async () => {
  const run = async (o: { thread?: Partial<OpenThread>; message: Record<string, unknown> }): Promise<unknown[]> => {
    const e = engine([call("1", "invoice_create")]);
    const T = "U";
    e.openThread({ ...thread(), id: T, ...o.thread });
    e.receive({ threadId: T, body: "bill Pat", author: person, ...o.message });
    await e.idle(T);
    const ended = e.events(T).flatMap((x) => (x.type === "turn.completed" ? [x.did] : []));
    assert.equal(ended.length, 1, "the turn ran and ended");
    return ended;
  };
  // the control: the same turn asked for by the person is counted
  assert.deepEqual(await run({ message: {} }), [["invoice_create"]]);
  assert.deepEqual(await run({ thread: { agents: [{ id: "intake", mode: "mention", watching: true }] }, message: {} }), [undefined], "a routine");
  assert.deepEqual(await run({ thread: { kind: "helper" }, message: {} }), [undefined], "a helper");
  assert.deepEqual(await run({ message: { author: { kind: "agent", id: "docs" }, body: "@intake bill Pat", asker: "dana" } }), [undefined], "an agent writing for them");
  assert.deepEqual(await run({ message: { author: { kind: "person", id: "erin" }, job: "dana" } }), [undefined], "run for one person on another line");
});
