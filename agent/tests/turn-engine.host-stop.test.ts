// The server stops while an agent is still answering: its session is closed under the turn, so the stream just ends. That is not an answer. The message waits for the next start, as after a power failure.
import test from "node:test";
import assert from "node:assert/strict";
import { createMemoryLeases, createMemoryQueue, createMemoryWaits, createTurnEngine, scriptedProvider, toolRunnerFrom } from "../src/turn-engine/index.ts";
import { createMemoryJournal } from "../src/turn-engine/journal.ts";
import { gate, manualClock, until } from "../src/turn-engine/harness.ts";
import type { DriverEvent, OpenThread } from "../src/turn-engine/index.ts";

const thread = (): OpenThread => ({ id: "T", kind: "chat", starter: "usr_dana", agents: [{ id: "intake", mode: "lead" }] });
const answer: DriverEvent[] = [{ type: "text", text: "The whole answer." }, { type: "done" }];

/** The first server gets as far as `before`, then stops; a second one starts on the same data. `last`: what the closed session still says. */
async function stopAfter(before: DriverEvent[], o: { last?: DriverEvent[]; stopping?: boolean } = {}) {
  const clock = manualClock();
  const shared = { queue: createMemoryQueue(), leases: createMemoryLeases(), journal: createMemoryJournal() };
  const cut = gate();
  let stopping = false;
  let reached = false;
  const ran: string[] = [];
  const common = {
    ...shared,
    now: clock.now,
    toolSafety: (n: string) => (n.startsWith("read_") ? ("read" as const) : ("unsafe" as const)),
    callTool: async (c: { id: string }) => {
      ran.push(c.id);
      return { ok: true, content: { rows: 3 } };
    },
  };
  const first = scriptedProvider({
    script: [...before, { type: "thinking", text: "" }, ...(o.last ?? [])],
    beforeEvent: (i) => {
      if (i !== before.length) return;
      reached = true;
      return cut.wait;
    },
  });
  const a = createTurnEngine({ ...common, holder: "host:a", openSession: first.openSession, stopping: () => stopping });
  a.openThread(thread());
  a.receive({ threadId: "T", author: { kind: "person", id: "usr_dana" }, body: "Finish the letter" });
  await until(() => reached);
  stopping = o.stopping !== false;
  cut.open();
  await a.idle("T");
  const second = scriptedProvider({ script: answer });
  const b = createTurnEngine({
    ...common,
    holder: "host:b",
    openSession: second.openSession,
    lostTurn: () => a.turns("T")[0]!.id,
  });
  b.openThread(thread());
  assert.equal(b.recover("T"), true, "the stopped server let the chat go");
  await b.idle("T");
  return { a, b, second, ran };
}
const said = (e: ReturnType<typeof createTurnEngine>): string[] =>
  e.messages("T").filter((m) => m.author.kind === "agent").map((m) => m.body);

test("a silent AI call cut by a stop is answered once after the start", async () => {
  const r = await stopAfter([]);
  assert.ok(!r.a.events("T").some((e) => e.type === "turn.completed"), "it does not count as answered");
  assert.equal(r.second.sends(), 1);
  assert.deepEqual(said(r.b), ["The whole answer."]);
});

test("half an answer is never posted as the whole one", async () => {
  const r = await stopAfter([{ type: "text", text: "First half, and then" }]);
  assert.deepEqual(said(r.a), []);
  assert.deepEqual(said(r.b), ["The whole answer."]);
});

test("an error the stop itself caused is not a failure: the message is answered after the start", async () => {
  const r = await stopAfter([], { last: [{ type: "error", code: "engine_error", message: "The engine ended before it answered." }] });
  assert.ok(!r.a.events("T").some((e) => e.type === "turn.failed"));
  assert.deepEqual(said(r.b), ["The whole answer."]);
});

test("finished steps are told to the next try and not run again", async () => {
  const r = await stopAfter([{ type: "tool_call", id: "c1", name: "send_email", input: {} }]);
  assert.deepEqual(r.ran, ["c1"], "sent once");
  assert.equal(r.second.sends(), 1);
  assert.match(String((r.second.sessions[0]!.inputs[0] as { notice?: string }).notice), /send_email/);
});

const ownCall = (id: string, name: string): DriverEvent => ({ type: "block", kind: "tool_call", payload: { id, name } });
const ownEnd = (id: string, more: object = {}): DriverEvent => ({ type: "block", kind: "tool_result", payload: { id, ok: true, ...more } });
const toldAtStart = (r: Awaited<ReturnType<typeof stopAfter>>): string =>
  String((r.second.sessions[0]?.inputs[0] as { notice?: string } | undefined)?.notice);

test("an engine cut off in a command of its own goes on, and is told to look whether it happened", async () => {
  const r = await stopAfter([ownCall("o1", "Read"), ownEnd("o1", { detail: "12 lines" }), ownCall("o2", "Bash")]);
  assert.equal(r.second.sends(), 1);
  assert.deepEqual(said(r.b), ["The whole answer."]);
  assert.match(toldAtStart(r), /Done: Read answered: 12 lines/);
  assert.match(toldAtStart(r), /Bash was started and its answer was not seen\. It may already be done/);
  assert.ok(!r.b.events("T").some((e) => e.type === "turn.failed" && e.code === "host_lost"));
});

test("a command it had only started in the background is not told as done: it ended with the server", async () => {
  const r = await stopAfter([ownCall("o1", "Bash"), ownEnd("o1", { launched: true })]);
  assert.equal(r.second.sends(), 1);
  assert.match(toldAtStart(r), /Bash was started and its answer was not seen/);
});

test("an engine cut off in a connected tool that may have sent something is not started again: a person is told", async () => {
  const r = await stopAfter([ownCall("o1", "mcp__mail__send")]);
  assert.equal(r.second.sends(), 0);
  assert.ok(r.b.events("T").some((e) => e.type === "turn.failed" && e.code === "host_lost"));
});

test("an answer that reached its end while the server stopped is kept, and not given twice", async () => {
  const r = await stopAfter([{ type: "text", text: "All of it." }], { last: [{ type: "done" }] });
  assert.deepEqual(said(r.a), ["All of it."]);
  assert.equal(r.second.sends(), 0);
});

test("an approval the agent was reading when the server stopped is still told to it after the start", async () => {
  const shared = { queue: createMemoryQueue(), leases: createMemoryLeases(), waits: createMemoryWaits(), now: manualClock().now };
  const cut = gate();
  let reached = false;
  let stopping = false;
  const callTool = toolRunnerFrom(async () => ({ kind: "held", result: { ok: false, content: { held: true } }, taskId: "tsk_1" }));
  const first = scriptedProvider({
    script: (i) => (i.resumed ? [{ type: "text", text: "Sen" }, { type: "thinking", text: "" }] : [{ type: "tool_call", id: "c1", name: "mail_send", input: {} }]),
    beforeEvent: (i) => {
      if (i !== 1) return;
      reached = true;
      return cut.wait;
    },
  });
  const a = createTurnEngine({ ...shared, holder: "host:a", openSession: first.openSession, callTool, stopping: () => stopping });
  a.openThread(thread());
  a.receive({ threadId: "T", author: { kind: "person", id: "usr_dana" }, body: "send it" });
  await a.idle("T");
  a.resume("tsk_1", { approved: true });
  await until(() => reached);
  stopping = true;
  cut.open();
  await a.idle("T");
  const second = scriptedProvider({ script: [{ type: "text", text: "Sent." }, { type: "done" }] });
  const b = createTurnEngine({ ...shared, holder: "host:b", openSession: second.openSession, callTool });
  b.openThread(thread());
  b.recover("T");
  await b.idle("T");
  assert.equal(second.sessions[0]?.inputs[0]?.resumed?.approved, true);
  assert.deepEqual(said(b), ["Sent."]);
});

test("an answer a person stopped stays stopped when the server stops too", async () => {
  const cut = gate();
  let reached = false;
  const shared = { queue: createMemoryQueue(), leases: createMemoryLeases(), now: manualClock().now };
  const p = scriptedProvider({
    script: [{ type: "text", text: "Half" }, { type: "thinking", text: "" }],
    beforeEvent: (i) => {
      if (i !== 1) return;
      reached = true;
      return cut.wait;
    },
  });
  const a = createTurnEngine({ ...shared, holder: "host:a", openSession: p.openSession, stopping: () => true });
  a.openThread(thread());
  a.receive({ threadId: "T", author: { kind: "person", id: "usr_dana" }, body: "Finish the letter" });
  await until(() => reached);
  const stopped = a.stop("T");
  cut.open();
  await stopped;
  await a.idle("T");
  assert.deepEqual(a.queue("T").map((q) => q.state), ["cancelled"]);
});

/** The server stops while a step runs, and what the step needs is closed under it: its work may be saved, and it still answers with an error. */
async function stopInsideStep(name: string, o: { stopping?: boolean; answersOk?: boolean; throws?: boolean } = {}) {
  const shared = { queue: createMemoryQueue(), leases: createMemoryLeases(), journal: createMemoryJournal(), now: manualClock().now };
  const inside = gate();
  const keys: Array<string | undefined> = [];
  let stopping = false;
  const toolSafety = (n: string) => (n === "send_email" ? ("unsafe" as const) : ("keyed" as const));
  const first = scriptedProvider({ script: [{ type: "tool_call", id: "c1", name, input: { title: "A" } }] });
  const a = createTurnEngine({
    ...shared,
    toolSafety,
    holder: "host:a",
    openSession: first.openSession,
    stopping: () => stopping,
    callTool: async (_c, ctx) => {
      keys.push(ctx.callKey);
      await inside.wait;
      if (o.throws) throw new Error("the log is closed");
      return o.answersOk ? { ok: true, content: { id: "tsk_1" } } : { ok: false, content: { code: "internal.unavailable", message: "Something went wrong" } };
    },
  });
  a.openThread(thread());
  a.receive({ threadId: "T", author: { kind: "person", id: "usr_dana" }, body: "Make the task" });
  await until(() => keys.length === 1);
  stopping = o.stopping !== false;
  inside.open();
  await a.idle("T");
  const second = scriptedProvider({ script: answer });
  const b = createTurnEngine({
    ...shared,
    toolSafety,
    holder: "host:b",
    openSession: second.openSession,
    lostTurn: () => a.turns("T")[0]!.id,
    callTool: async (_c, ctx) => {
      keys.push(ctx.callKey);
      return { ok: true, content: { id: "tsk_1" } };
    },
  });
  b.openThread(thread());
  b.recover("T");
  await b.idle("T");
  return { b, keys, sends: second.sends(), told: String((second.sessions[0]?.inputs[0] as { notice?: string } | undefined)?.notice) };
}

for (const throws of [false, true])
  test(`a step that ${throws ? "broke" : "answered with an error"} because the server stopped is not told as failed: it is asked again under its own name`, async () => {
    const r = await stopInsideStep("tasks_create", { throws });
    assert.equal(r.keys.length, 2);
    assert.ok(r.keys[0]);
    assert.equal(r.keys[1], r.keys[0], "the same name, so the server answers it once");
    assert.doesNotMatch(r.told, /failed/);
    assert.match(r.told, /tasks_create.*answered.*tsk_1/);
    assert.deepEqual(said(r.b), ["The whole answer."]);
  });

test("a step that cannot be asked twice and broke because the server stopped goes to a person", async () => {
  const r = await stopInsideStep("send_email");
  assert.equal(r.keys.length, 1, "never sent again");
  assert.equal(r.sends, 0);
  assert.ok(r.b.events("T").some((e) => e.type === "turn.failed" && e.code === "host_lost"));
});

test("a step that finished while the server stopped is done, and not asked again", async () => {
  const r = await stopInsideStep("send_email", { answersOk: true });
  assert.equal(r.keys.length, 1);
  assert.match(r.told, /Done: send_email answered/);
});

const REFUSED = { ok: false, content: { error: { say: "This may already have gone through.", details: { reason: "may_have_taken_effect" } } } };
/** A step is cut by a stop, the second server asks it again (`again`), stops too, and a third one starts. */
async function stopTwice(again: "refused" | "cut") {
  const shared = { queue: createMemoryQueue(), leases: createMemoryLeases(), journal: createMemoryJournal(), now: manualClock().now, toolSafety: () => "keyed" as const };
  const names: string[] = [];
  const notes: string[] = [];
  let last = "";
  const server = async (holder: string, answers: typeof REFUSED, script: DriverEvent[], stops: "in the step" | "in the answer" | "never") => {
    let stopping = false;
    const p = scriptedProvider({ script, beforeEvent: () => void (stopping ||= stops === "in the answer") });
    const lost = last;
    const e = createTurnEngine({
      ...shared,
      holder,
      openSession: p.openSession,
      stopping: () => stopping,
      lostTurn: () => lost,
      callTool: async (_c, ctx) => {
        names.push(`${ctx.turnId}/${ctx.callKey}`);
        stopping ||= stops === "in the step";
        return answers;
      },
    });
    e.openThread(thread());
    if (holder === "host:a") e.receive({ threadId: "T", author: { kind: "person", id: "usr_dana" }, body: "Make the task" });
    else e.recover("T");
    await e.idle("T");
    last = e.turns("T").at(-1)?.id ?? last;
    const told = (p.sessions[0]?.inputs[0] as { notice?: string } | undefined)?.notice;
    if (told) notes.push(told);
    return e;
  };
  const broke = { ok: false, content: { error: { say: "Something went wrong.", details: { reason: "closed" } } } };
  await server("host:a", broke, [{ type: "tool_call", id: "c1", name: "tasks_create", input: {} }], "in the step");
  await server("host:b", again === "refused" ? REFUSED : broke, [{ type: "thinking", text: "" }], again === "refused" ? "in the answer" : "in the step");
  const c = await server("host:c", broke, answer, "never");
  return { c, names, notes };
}
for (const again of ["refused", "cut"] as const)
  test(`a step nobody can vouch for is told as maybe done, also after a second stop, and never sent under another name (${again})`, async () => {
    const r = await stopTwice(again);
    assert.equal(new Set(r.names).size, 1, r.names.join());
    assert.ok(r.notes.length > 0);
    if (again === "refused") assert.equal(r.notes.length, 2, "both starts told the agent");
    for (const n of again === "refused" ? r.notes : r.notes.slice(-1)) {
      assert.match(n, /tasks_create.*may already be done/);
      assert.doesNotMatch(n, /failed/);
    }
    assert.deepEqual(said(r.c), ["The whole answer."]);
  });

/** A step nobody can vouch for is cut by a stop, so its message goes to a person. Then somebody asks again, on servers that may stop too. */
function afterALostStep() {
  const shared = { queue: createMemoryQueue(), leases: createMemoryLeases(), journal: createMemoryJournal(), now: manualClock().now, toolSafety: () => "unsafe" as const };
  let last = "";
  /** One server's life: what the agent is told when `asks` writes (or when what was cut is taken up again). */
  const server = async (holder: string, script: DriverEvent[], o: { asks?: string; stops?: "in the step" | "in the answer" } = {}) => {
    let stopping = false;
    const p = scriptedProvider({ script, beforeEvent: () => void (stopping ||= o.stops === "in the answer") });
    const lost = last;
    const e = createTurnEngine({
      ...shared,
      holder,
      newId: (k) => `${holder}_${k}_${++n}`,
      openSession: p.openSession,
      stopping: () => stopping,
      lostTurn: () => lost,
      callTool: async () => {
        stopping ||= o.stops === "in the step";
        return { ok: false, content: { error: { say: "The private price is 400." } } };
      },
    });
    e.openThread(thread());
    e.recover("T");
    if (o.asks) e.receive({ threadId: "T", author: { kind: "person", id: o.asks }, body: "Please go on" });
    await e.idle("T");
    last = e.turns("T").at(-1)?.id ?? last;
    return p.sessions.flatMap((x) => x.inputs).map((i) => String((i as { notice?: string }).notice ?? ""));
  };
  let n = 0;
  const cut = () => server("host:a", [{ type: "tool_call", id: "c1", name: "send_email", input: { to: "secret@example.com" } }], { asks: "usr_dana", stops: "in the step" });
  return { server, cut };
}

test("after a step nobody can vouch for, the agent's next answer in the chat is told that it may be done, once", async () => {
  const r = afterALostStep();
  await r.cut();
  const [told, then] = [await r.server("host:b", answer, { asks: "usr_dana" }), await r.server("host:c", answer, { asks: "usr_dana" })];
  assert.equal(told.length, 1);
  assert.match(told[0]!, /send_email.*may already be done/);
  assert.equal(then.length, 1);
  assert.doesNotMatch(then[0]!, /send_email/, "an answer was finished with it, so it is not told again");
});

test("it is told again when the server stops before that next answer is finished", async () => {
  const r = afterALostStep();
  await r.cut();
  const first = await r.server("host:b", [{ type: "thinking", text: "" }], { asks: "usr_dana", stops: "in the answer" });
  assert.match(first[0]!, /send_email.*may already be done/);
  const second = await r.server("host:c", answer);
  assert.equal(second.length, 1, "the message that was cut is taken up again");
  assert.match(second[0]!, /send_email.*may already be done/);
});

test("somebody else who asks next does not get what the step was sent or what it answered", async () => {
  const r = afterALostStep();
  await r.cut();
  const [told] = await r.server("host:b", answer, { asks: "usr_omar" });
  assert.match(told!, /send_email.*may already be done/);
  assert.doesNotMatch(told!, /secret@example|private price/);
});
