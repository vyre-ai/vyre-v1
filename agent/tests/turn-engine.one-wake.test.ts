// Several messages that wait for one agent wake it once (DESIGN-AGENTS-2.0 part 4): it reads them all in one turn, and none is lost when the host dies in that turn.
import test from "node:test";
import assert from "node:assert/strict";
import {
  createTurnEngine,
  createMemoryLeases,
  createMemoryMessages,
  createMemoryQueue,
  scriptedProvider,
} from "../src/turn-engine/index.ts";
import type { DriverEvent, OpenThread } from "../src/turn-engine/index.ts";
import type { StoredMessage, TurnInput } from "../src/turn-engine/types.ts";
import { defaultPrompt } from "../src/drivers/cli/prompt.ts";
import { chatOf } from "../src/drivers/api/messages.ts";
import { chatRows } from "../src/engine/rows.ts";
import type { LogRow } from "../src/engine/store.ts";
import { gate, manualClock, until } from "../src/turn-engine/harness.ts";
import { NO_VERDICT } from "../src/tools/hooks.ts";

const person = (id: string) => ({ kind: "person" as const, id });
const ok: DriverEvent[] = [
  { type: "text", text: "ok" },
  { type: "usage", inputTokens: 10, outputTokens: 2 },
  { type: "done" },
];
const thread = (): OpenThread => ({
  id: "T",
  kind: "chat",
  starter: "dana",
  agents: [{ id: "intake", mode: "lead" }],
});

/** An engine whose first turn is held open, so what is sent meanwhile waits. */
function busy() {
  const hold = gate();
  let first = true;
  const p = scriptedProvider({
    script: ok,
    beforeEvent: async (i) => {
      if (i === 0 && first) {
        first = false;
        await hold.wait;
      }
    },
  });
  const engine = createTurnEngine({ holder: "host:s", openSession: p.openSession });
  engine.openThread(thread());
  const say = (who: string, body: string) => engine.receive({ threadId: "T", author: person(who), body });
  const reads = (): string[][] =>
    p.sessions
      .flatMap((s) => s.inputs)
      .map((i) => [...(i.waiting ?? []).map((m) => m.body), ...(i.trigger ? [i.trigger.body] : [])]);
  return { engine, p, hold, say, reads };
}

test("three messages that wait for one agent start one turn, which reads all three in order", async () => {
  const w = busy();
  w.say("dana", "start");
  await until(() => w.p.sessions.length === 1);
  for (const b of ["one", "two", "three"]) w.say("dana", b);
  w.hold.open();
  await w.engine.idle("T");
  assert.deepEqual(w.reads(), [["start"], ["one", "two", "three"]]);
  assert.equal(w.engine.turns("T").length, 2);
  assert.ok(w.engine.queue("T").every((r) => r.state === "done" || r.state === "consumed"));
});

test("a message from someone else gets a turn of its own, and the order is kept", async () => {
  const w = busy();
  w.say("dana", "start");
  await until(() => w.p.sessions.length === 1);
  w.say("dana", "one");
  w.say("sam", "two");
  w.say("dana", "three");
  w.hold.open();
  await w.engine.idle("T");
  assert.deepEqual(w.reads(), [["start"], ["one"], ["two"], ["three"]]);
  assert.deepEqual(
    w.engine.turns("T").map((t) => t.asker),
    ["dana", "dana", "sam", "dana"],
  );
});

/** Host A dies in a turn that carries "one" and "two"; host B takes the chat over. */
async function dies(meanwhile?: (messages: ReturnType<typeof createMemoryMessages>) => void) {
  const clock = manualClock();
  const queue = createMemoryQueue();
  const leases = createMemoryLeases();
  const messages = createMemoryMessages();
  const h1 = gate();
  const h2 = gate();
  let n = 0;
  const pa = scriptedProvider({
    script: ok,
    beforeEvent: async (i) => {
      if (i === 0) await (n++ === 0 ? h1 : h2).wait;
    },
  });
  const pb = scriptedProvider({ script: ok });
  const base = { queue, leases, messages, now: clock.now };
  const a = createTurnEngine({ ...base, holder: "host:a", openSession: pa.openSession });
  const b = createTurnEngine({ ...base, holder: "host:b", openSession: pb.openSession });
  a.openThread(thread());
  a.receive({ threadId: "T", author: person("dana"), body: "start" });
  await until(() => pa.sends() === 1);
  a.receive({ threadId: "T", author: person("dana"), body: "one" });
  a.receive({ threadId: "T", author: person("dana"), body: "two" });
  h1.open();
  await until(() => pa.sends() === 2);
  meanwhile?.(messages);
  b.openThread(thread());
  clock.advance(21_000);
  assert.equal(b.recover("T"), true);
  await b.idle("T");
  const got = pb.sessions
    .flatMap((s) => s.inputs)
    .map((i) => [...(i.waiting ?? []).map((m) => m.body), ...(i.trigger ? [i.trigger.body] : [])]);
  h2.open();
  await a.stop("T");
  await a.idle("T");
  return got;
}

test("the host dies in the turn that carries two messages: the next host reads both again", async () => {
  assert.deepEqual(await dies(), [["one", "two"]]);
});

test("the agent posted a word on the way and then the host died: that word is not taken for the answer", async () => {
  const got = await dies((messages) => {
    messages.append({
      id: "progress",
      threadId: "T",
      author: { kind: "agent", id: "intake" },
      mentions: [],
      depth: 1,
      body: "Looking into it",
    });
  });
  assert.deepEqual(got, [["one", "two"]]);
});

test("a person's extra words in a turn another agent asked for do not start the count of handovers again after a restart", async () => {
  const clock = manualClock();
  const shared = { queue: createMemoryQueue(), leases: createMemoryLeases(), messages: createMemoryMessages(), now: clock.now };
  const go = gate();
  const hang = gate();
  const pa = scriptedProvider({
    script: [{ type: "tool_call", id: "c1", name: "files.read", input: {} }, ...ok],
    beforeEvent: async (i) => {
      await (i === 0 ? go : hang).wait;
    },
  });
  const pb = scriptedProvider({ script: ok });
  const a = createTurnEngine({
    ...shared,
    holder: "host:a",
    openSession: pa.openSession,
    callTool: async () => ({ ok: true, content: "x" }),
  });
  const b = createTurnEngine({ ...shared, holder: "host:b", openSession: pb.openSession });
  const room = (): OpenThread => ({ ...thread(), agents: [{ id: "intake", mode: "lead" }, { id: "scout", mode: "listen" }] });
  a.openThread(room());
  const ask = { kind: "agent" as const, id: "scout" };
  a.receive({ threadId: "T", author: ask, asker: "dana", mentions: [{ kind: "agent", id: "intake" }], depth: 2, body: "look" });
  await until(() => pa.sends() === 1);
  a.receive({ threadId: "T", author: person("dana"), body: "and quickly" });
  go.open();
  await until(() => (pa.sessions[0]?.injected.length ?? 0) === 1);
  shared.queue.list("T")[0]!.touched = false; // a tool that only reads may run again
  b.openThread(room());
  clock.advance(21_000);
  assert.equal(b.recover("T"), true);
  await b.idle("T");
  const read = pb.sessions[0]!.inputs[0]!;
  assert.deepEqual([...(read.waiting ?? []), read.trigger!].map((m) => m.body), ["look", "and quickly"]);
  assert.equal(shared.messages.recent("T", 1)[0]!.depth, 3);
  hang.open();
  await a.stop("T");
  await a.idle("T");
});

test("a message taken back while it waits is not read, and the others still are", async () => {
  const queue = createMemoryQueue();
  const p = scriptedProvider({ script: ok });
  const engine = createTurnEngine({ holder: "host:s", openSession: p.openSession, queue });
  engine.openThread(thread());
  const row = (messageId: string) =>
    queue.enqueue({
      threadId: "T",
      kind: "message",
      messageId,
      agentId: "intake",
      from: "dana",
      priority: 0,
      enqueuedAt: 0,
      routine: false,
      steer: false,
    }).qseq;
  const [a, b, c] = [row("m1"), row("m2"), row("m3")];
  // what a restart finds: the turn that read all three waits again
  queue.fold("T", c, [a, b]);
  assert.equal(engine.dropQueued("T", "m2"), 1);
  assert.deepEqual(
    queue.list("T").map((r) => r.state),
    ["consumed", "cancelled", "queued"],
  );
  assert.equal(engine.dropQueued("T", "m3"), 1);
  assert.deepEqual(
    queue.list("T").map((r) => r.state),
    ["queued", "cancelled", "cancelled"],
  );
});

test("one wake reads a bounded number of messages; the rest gets the next one, none is left out", async () => {
  const w = busy();
  w.say("dana", "start");
  await until(() => w.p.sessions.length === 1);
  for (let i = 0; i < 60; i++) w.say("dana", `n${i}`);
  w.hold.open();
  await w.engine.idle("T");
  assert.deepEqual(
    w.reads().map((r) => r.length),
    [1, 50, 10],
  );
  assert.deepEqual(
    w.reads().slice(1).flat(),
    Array.from({ length: 60 }, (_, i) => `n${i}`),
  );
});

test("long messages are not all read in one wake; the rest gets the next one, and one that is too long alone is still read", async () => {
  const w = busy();
  w.say("dana", "start");
  await until(() => w.p.sessions.length === 1);
  const long = ["a".repeat(9_000), "b".repeat(9_000), "c".repeat(9_000), "d".repeat(30_000)];
  for (const b of long) w.say("dana", b);
  w.hold.open();
  await w.engine.idle("T");
  assert.deepEqual(
    w.reads().map((r) => r.map((b) => `${b[0]}${b.length}`)),
    [["s5"], ["a9000", "b9000"], ["c9000"], ["d30000"]],
  );
});

test("a waiting message the person went back before is not read with the others", async () => {
  const w = busy();
  w.say("dana", "start");
  await until(() => w.p.sessions.length === 1);
  for (const b of ["one", "two", "three"]) w.say("dana", b);
  w.engine.hide("T", 1, 2); // "one" is the second message of the chat
  w.hold.open();
  await w.engine.idle("T");
  assert.deepEqual(w.reads(), [["start"], ["two", "three"]]);
});

const stored = (id: string, threadSeq: number, body: string, who?: string): StoredMessage => ({
  id,
  threadId: "T",
  threadSeq,
  author: who ? { kind: "agent", id: who } : person("dana"),
  mentions: [],
  depth: 0,
  body,
});
/** "one" and "two" were sent while the agent still wrote "answer", so both stand before it in the chat. */
const input = (): TurnInput => {
  const [start, one, two, answer] = [
    stored("m1", 1, "start"),
    stored("m2", 2, "one"),
    stored("m3", 3, "two"),
    stored("m4", 4, "answer", "intake"),
  ];
  return {
    threadId: "T",
    turnId: "t2",
    agent: { id: "intake", mode: "lead" },
    trigger: two,
    waiting: [one],
    asker: "dana",
    history: [start, one, two, answer],
  };
};

test("a session that goes on is told every waiting message, also one that stands before its last answer", () => {
  const text = defaultPrompt(input(), false);
  assert.equal(text.match(/\bone\b/g)?.length, 1, text);
  assert.equal(text.match(/\btwo\b/g)?.length, 1, text);
  assert.ok(text.indexOf("one") < text.indexOf("two"));
  assert.doesNotMatch(text, /start/);
});

test("a saved conversation gets each message it does not have yet, once, whatever it already read after it", () => {
  const have = (id: string, chatSeq: number, text: string): LogRow => ({
    kind: "msg",
    msg: { role: "user", text },
    messageId: id,
    chatSeq,
    join: true,
  });
  const words = (rows: LogRow[]): string[] =>
    rows.map((r) => (r.kind === "msg" && r.msg.role === "user" ? r.msg.text : ""));
  assert.deepEqual(words(chatRows(input(), [have("m1", 1, "start"), have("m9", 9, "added on the way")])), [
    "one",
    "two",
  ]);
  assert.deepEqual(words(chatRows(input(), [have("m1", 1, "start"), have("m2", 2, "one")])), ["two"]);
});

test("a message older than the part of the chat a turn reads is still read", () => {
  const i = input();
  assert.deepEqual(
    chatOf({ ...i, history: i.history.slice(2) }).map((m) => m.body),
    ["one", "two", "answer"],
  );
});

/** The first turn is held open; `then` is what the engine says in each turn after it. */
function second(then: (turn: number) => DriverEvent[], extra: object = {}) {
  const hold = gate();
  let n = 0;
  const p = scriptedProvider({
    script: () => (n++ === 0 ? ok : then(n)),
    beforeEvent: async (i) => {
      if (i === 0 && n <= 1) await hold.wait;
    },
  });
  const engine = createTurnEngine({ holder: "host:s", openSession: p.openSession, ...extra });
  engine.openThread(thread());
  const reads = (): string[][] =>
    p.sessions
      .flatMap((s) => s.inputs)
      .map((i) => [...(i.waiting ?? []).map((m) => m.body), ...(i.trigger ? [i.trigger.body] : [])]);
  const run = async (): Promise<void> => {
    engine.receive({ threadId: "T", author: person("dana"), body: "start" });
    await until(() => p.sends() === 1);
    for (const body of ["one", "two"]) engine.receive({ threadId: "T", author: person("dana"), body });
    hold.open();
    await engine.idle("T");
  };
  return { engine, reads, run };
}

test("a turn that waited for the person's Vault goes on with every message it was reading", async () => {
  const locked: DriverEvent[] = [
    { type: "error", code: "engine.vault_locked", message: "Your Vault is locked on this computer." },
  ];
  const w = second((turn) => (turn === 2 ? locked : ok));
  await w.run();
  assert.equal(w.engine.parkedLocked().length, 1);
  assert.equal(w.engine.resumeLocked("dana"), 1);
  await w.engine.idle("T");
  assert.deepEqual(w.reads(), [["start"], ["one", "two"], ["one", "two"]]);
});

test("a rule that checks what is sent to an agent sees every message of the turn, and can stop it on an older one", async () => {
  const seen: string[] = [];
  const hooks = {
    fire: async (f: { event: string; prompt?: string }) => {
      if (f.event !== "prompt.submit") return NO_VERDICT;
      seen.push(f.prompt ?? "");
      return f.prompt === "one"
        ? {
            block: { reason: "no client names here", hookId: "hok_1", by: "usr_admin", scope: "space" as const },
            notes: [],
            ran: 1,
          }
        : NO_VERDICT;
    },
  };
  const w = second(() => ok, { hooks });
  await w.run();
  assert.deepEqual(seen, ["start", "one"]);
  assert.deepEqual(w.reads(), [["start"]], "nothing of the stopped turn reached the model");
  assert.equal(w.engine.turns("T").at(-1)?.error?.code, "hook_blocked");
});
