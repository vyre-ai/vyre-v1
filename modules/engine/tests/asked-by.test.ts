// engine.turn.asked_by: who asked for the turn that is making this call, read from the queue and the message mirror. Only a person's own message counts, and only for a server-side nested call.
import test from "node:test";
import assert from "node:assert/strict";
import { extraHandlers } from "../handlers/extra/index.ts";
import { codeOf, contractErrors, harness } from "../fixtures/harness.ts";
import { askedWords, rootAndTyped } from "../handlers/extra/threads.ts";
import { ensure } from "../projections.ts";
import type { EngineCtx } from "../projections.ts";

const T = "thr_ask",
  A = "agt_dex",
  PERSON = "usr_maya",
  OTHER = "usr_omar";
const H = extraHandlers;
const agentCtx = (h: ReturnType<typeof harness>, over: Partial<EngineCtx> = {}): EngineCtx => ({
  ...h.ctx,
  principal: { kind: "agent", id: A },
  actingFor: PERSON,
  thread: T,
  depth: 1,
  ...over,
});
/** `typed: false` is a person-authored line they did not type: a poke, a helper's restart line, a line a module posted in their name. */
const say = (
  h: ReturnType<typeof harness>,
  id: string,
  seq: number,
  kind: string,
  who: string,
  at = 1000,
  typed = true,
): void => {
  ensure(h.ctx.db);
  if (typed && kind === "person")
    h.ctx.db.run("INSERT OR IGNORE INTO engine_typed_message (message_id, thread_id, at) VALUES (?, ?, ?)", id, T, at);
  h.ctx.db.run(
    "INSERT INTO engine_messages (id, thread_id, thread_seq, author_kind, author_id, mentions, depth, body, at) VALUES (?, ?, ?, ?, ?, '[]', 0, 'x', ?)",
    id,
    T,
    seq,
    kind,
    who,
    at,
  );
};
function run(
  h: ReturnType<typeof harness>,
  row: { kind: "message" | "interrupt" | "wake" | "handoff"; messageId?: string; from: string; routine?: boolean },
): number {
  const { qseq } = H["engine.turn.enqueue"](h.server, {
    threadId: T,
    agentId: A,
    kind: row.kind,
    ...(row.messageId ? { messageId: row.messageId } : {}),
    from: row.from,
  });
  if (row.routine) h.ctx.db.run("UPDATE engine_thread_queue SET routine = 1 WHERE qseq = ?", qseq);
  H["engine.turn.start"](h.server, { threadId: T, agentId: A, qseq, placement: "host", engine: "anthropic", model: "m" });
  return qseq;
}

test("a turn a person's own message started is asked by that person, with the message", async () => {
  const h = harness();
  say(h, "msg_a", 1, "person", PERSON, 5000);
  run(h, { kind: "message", messageId: "msg_a", from: PERSON });
  const out = await H["engine.turn.asked_by"](agentCtx(h), {});
  assert.deepEqual(out, {
    kind: "message",
    routine: false,
    goalWake: "",
    beganBy: PERSON,
    askedBy: { person: PERSON, messageIds: ["msg_a"], at: 5000 },
  });
  assert.deepEqual(contractErrors("engine.turn.asked_by", "out", out), []);
});

test("a person's message added while the turn runs counts; another person's does not", async () => {
  const h = harness();
  say(h, "msg_a", 1, "person", PERSON, 5000);
  say(h, "msg_b", 2, "person", PERSON, 6000);
  say(h, "msg_c", 3, "person", OTHER, 7000);
  const q = run(h, { kind: "message", messageId: "msg_a", from: PERSON });
  for (const m of ["msg_b", "msg_c"]) {
    const { qseq } = H["engine.turn.enqueue"](h.server, {
      threadId: T,
      agentId: A,
      kind: "message",
      messageId: m,
      from: m === "msg_c" ? OTHER : PERSON,
    });
    h.ctx.db.run("UPDATE engine_thread_queue SET steer = 1, state = 'consumed', folded_into = ? WHERE qseq = ?", q, qseq);
    assert.ok(qseq > q);
  }
  assert.deepEqual((await H["engine.turn.asked_by"](agentCtx(h), {})).askedBy, {
    person: PERSON,
    messageIds: ["msg_a", "msg_b"],
    at: 6000,
  });
});

test("a message taken into the turn before does not count for the turn after it, though it was sent later", async () => {
  const h = harness();
  for (const [i, id] of ["msg_a", "msg_b", "msg_c"].entries()) say(h, id, i + 1, "person", PERSON, 5000 + i);
  const first = run(h, { kind: "message", messageId: "msg_a", from: PERSON });
  const line = (messageId: string): number =>
    H["engine.turn.enqueue"](h.server, { threadId: T, agentId: A, kind: "message", messageId, from: PERSON }).qseq;
  const next = line("msg_b");
  const late = line("msg_c");
  assert.ok(late > next);
  h.ctx.db.run("UPDATE engine_thread_queue SET steer = 1, state = 'consumed', folded_into = ? WHERE qseq = ?", first, late);
  h.ctx.db.run("UPDATE engine_thread_queue SET state = 'done' WHERE qseq = ?", first);
  h.ctx.db.run("UPDATE engine_thread_queue SET state = 'running' WHERE qseq = ?", next);
  assert.deepEqual((await H["engine.turn.asked_by"](agentCtx(h), {})).askedBy, { person: PERSON, messageIds: ["msg_b"], at: 5001 });
});

test("a wake, a hand-off, a routine and a watcher turn are never asked for by a person", async () => {
  for (const row of [
    { kind: "wake" as const, from: PERSON },
    { kind: "handoff" as const, from: PERSON },
    { kind: "message" as const, messageId: "msg_a", from: PERSON, routine: true },
  ]) {
    const h = harness();
    say(h, "msg_a", 1, "person", PERSON);
    run(h, row);
    const out = await H["engine.turn.asked_by"](agentCtx(h), {});
    assert.equal(out.askedBy, undefined, JSON.stringify(row));
    assert.equal(out.kind, row.kind);
  }
});

test("a turn an agent's message started is not asked for, even when it speaks for the person", async () => {
  const h = harness();
  say(h, "msg_a", 1, "agent", "agt_other");
  run(h, { kind: "message", messageId: "msg_a", from: PERSON });
  assert.equal((await H["engine.turn.asked_by"](agentCtx(h), {})).askedBy, undefined);
});

test("no running turn for this agent in this chat: nobody asked", async () => {
  const h = harness();
  say(h, "msg_a", 1, "person", PERSON);
  H["engine.turn.enqueue"](h.server, { threadId: T, agentId: A, kind: "message", messageId: "msg_a", from: PERSON }); // queued, not running
  assert.deepEqual((await H["engine.turn.asked_by"](agentCtx(h), {})), { kind: "none", routine: false });
  run(h, { kind: "message", messageId: "msg_a", from: PERSON });
  assert.deepEqual(
    (await H["engine.turn.asked_by"](agentCtx(h, { thread: "thr_elsewhere" }), {})),
    { kind: "none", routine: false },
    "another chat",
  );
  assert.deepEqual(
    (await H["engine.turn.asked_by"](agentCtx(h, { principal: { kind: "agent", id: "agt_else" } }), {})),
    { kind: "none", routine: false },
    "another agent",
  );
  assert.deepEqual(
    (await H["engine.turn.asked_by"](agentCtx(h, { principal: { kind: "person", id: PERSON } }), {})),
    { kind: "none", routine: false },
    "a person has no turn",
  );
});

test("only the server's own nested call may ask: a call straight from outside, or one forwarded for a caller, is refused", async () => {
  const h = harness();
  say(h, "msg_a", 1, "person", PERSON);
  run(h, { kind: "message", messageId: "msg_a", from: PERSON });
  for (const over of [{ depth: 0 }, { depth: undefined }, { forwarded: true }])
    await assert.rejects(
      async () => H["engine.turn.asked_by"](agentCtx(h, over), {}),
      (e) => codeOf(e) === "permission.role_lacks_permission",
    );
});

test("a line a person did not type is never asking: a poke, a helper's restart line, the owner pressing a card, an automation's chat post", async () => {
  // all of these are authored by the person and reach the queue as their message, but chat does not mark them typed (chat/handlers/post.ts:150), so the engine keeps no typed row
  for (const what of [
    "a poke",
    "a helper's restart line",
    "the owner pressing Pause on a goal card",
    "a Personal Automation's chat post",
    "a nested chat.post with a person principal",
  ]) {
    const h = harness();
    say(h, "msg_a", 1, "person", PERSON, 1000, false);
    run(h, { kind: "message", messageId: "msg_a", from: PERSON });
    const out = await H["engine.turn.asked_by"](agentCtx(h), {});
    assert.equal(out.askedBy, undefined, what);
    assert.equal(out.kind, "message");
  }
});

test("a typed message that starts the turn counts, and a steering line that was not typed does not join it", async () => {
  const h = harness();
  say(h, "msg_a", 1, "person", PERSON, 5000);
  say(h, "msg_b", 2, "person", PERSON, 6000, false);
  const q = run(h, { kind: "message", messageId: "msg_a", from: PERSON });
  const { qseq } = H["engine.turn.enqueue"](h.server, {
    threadId: T,
    agentId: A,
    kind: "message",
    messageId: "msg_b",
    from: PERSON,
  });
  h.ctx.db.run("UPDATE engine_thread_queue SET steer = 1, state = 'consumed', folded_into = ? WHERE qseq = ?", q, qseq);
  assert.deepEqual((await H["engine.turn.asked_by"](agentCtx(h), {})).askedBy, {
    person: PERSON,
    messageIds: ["msg_a"],
    at: 5000,
  });
});

test("a failed watcher turn retried by the owner is still a routine turn, so it is not asked for", async () => {
  const h = harness({ threads: [{ threadId: T, agents: [] }] });
  say(h, "msg_a", 1, "person", PERSON);
  const q = run(h, { kind: "message", messageId: "msg_a", from: PERSON, routine: true });
  const turnId = String(h.rows("SELECT turn_id FROM engine_turns WHERE qseq = ?", q)[0]!["turn_id"]);
  await H["engine.turn.finish"](h.server, {
    turnId,
    outcome: "failed",
    error: { code: "provider.unavailable", message: "Down", next: [], traceId: "0123456789abcdef0123456789abcdef" },
  });
  await H["engine.turn.retry"]({ ...h.ctx, principal: { kind: "person", id: PERSON } }, { turnId });
  const retry = h.rows("SELECT qseq, routine FROM engine_thread_queue ORDER BY qseq DESC LIMIT 1")[0]!;
  assert.equal(retry["routine"], 1, "the retry keeps the routine mark");
  h.ctx.db.run("UPDATE engine_thread_queue SET state = 'running' WHERE qseq = ?", retry["qseq"]);
  assert.equal((await H["engine.turn.asked_by"](agentCtx(h), {})).askedBy, undefined);
});

// The answer is keyed by (thread, agent), so a call still on its way from a turn the owner just interrupted finds the owner's new message running. The stamp on the call says which turn it was made in.
test("a late call from a stopped turn does not pass as asked by the interrupt that replaced it", async () => {
  const h = harness();
  say(h, "msg_int", 1, "person", PERSON, 7000);
  const wake = run(h, { kind: "wake", from: PERSON });
  h.ctx.db.run("UPDATE engine_thread_queue SET state = 'stopping' WHERE qseq = ?", wake);
  const { qseq } = H["engine.turn.enqueue"](h.server, {
    threadId: T,
    agentId: A,
    kind: "interrupt",
    messageId: "msg_int",
    from: PERSON,
  });
  h.ctx.db.run("UPDATE engine_thread_queue SET state = 'running' WHERE qseq = ?", qseq);
  const asks = async (turn?: { kind: string; authorId?: string }) => (await H["engine.turn.asked_by"]({ ...agentCtx(h), ...(turn ? { turn } : {}) }, {})).askedBy?.person;
  assert.equal(await asks({ kind: "wake" }), undefined, "made in the stopped wake turn");
  assert.equal(await asks({ kind: "message", authorId: "agt_other" }), undefined, "made in a turn another agent's message started");
  assert.equal(await asks({ kind: "interrupt", authorId: PERSON }), PERSON, "made in the new turn");
  assert.equal(await asks(), PERSON, "no stamp: the queue alone says it");
});

test("a database from rc.26 (every engine table, no typed-message table) is brought up by ensure() without a duplicate-column error", () => {
  const h = harness();
  ensure(h.ctx.db);
  h.ctx.db.run("DROP TABLE engine_typed_message");
  // a second handle onto the same file: ensure() probes again, finds the new table missing and runs the whole list, whose ALTERs (0010, 0014) have already been applied
  const again = { ...h.ctx.db } as typeof h.ctx.db;
  assert.doesNotThrow(() => ensure(again));
  assert.deepEqual(h.rows("SELECT message_id FROM engine_typed_message"), [], "the table is back");
});

/** An answer the person pressed: theirs, but not their own words. */
const press = (h: ReturnType<typeof harness>, id: string, seq: number, who = PERSON): void => {
  say(h, id, seq, "person", who, 1000, false);
  h.ctx.db.run("INSERT INTO engine_pressed_message (message_id, thread_id, at) VALUES (?, ?, ?)", id, T, 1000);
};

test("a pressed answer is no order for what only an order may do, names who answered, and is work they began", async () => {
  const h = harness();
  press(h, "msg_p", 1);
  h.ctx.db.run("UPDATE engine_pressed_message SET own = 1");
  run(h, { kind: "message", messageId: "msg_p", from: PERSON });
  const out = await H["engine.turn.asked_by"](agentCtx(h), {});
  assert.deepEqual(out, { kind: "message", routine: false, goalWake: "", beganBy: PERSON, answeredBy: PERSON });
  assert.deepEqual(contractErrors("engine.turn.asked_by", "out", out), []);
});

test("an answer counts as the person's word only when nothing from outside had come in, and never for a late call, another person's line or a message read with it", async () => {
  const asked = async (h: ReturnType<typeof harness>, turn?: unknown): Promise<unknown> =>
    ((await H["engine.turn.asked_by"](agentCtx(h, turn ? ({ turn } as never) : undefined), {})) as { beganBy?: string }).beganBy;
  const own = (h: ReturnType<typeof harness>): void => h.ctx.db.run("UPDATE engine_pressed_message SET own = 1 WHERE message_id = 'msg_p'") as never;
  const outside = harness();
  press(outside, "msg_p", 1);
  run(outside, { kind: "message", messageId: "msg_p", from: PERSON });
  assert.equal(await asked(outside), undefined);
  const looked = await H["engine.turn.asked_by"](agentCtx(outside), {});
  assert.deepEqual(looked, { kind: "message", routine: false, goalWake: "", lookBy: PERSON, answeredBy: PERSON });
  assert.deepEqual(contractErrors("engine.turn.asked_by", "out", looked), []);
  own(outside);
  assert.equal(await asked(outside), PERSON);
  assert.equal(await asked(outside, { kind: "message", authorId: OTHER, row: 99 }), undefined);
  assert.equal(await asked(outside, { kind: "wake", row: 99 }), undefined);
  const theirs = harness();
  press(theirs, "msg_p", 1, OTHER);
  own(theirs);
  run(theirs, { kind: "message", messageId: "msg_p", from: PERSON });
  assert.equal(await asked(theirs), undefined);
});

test("nobody answered when the line was posted in their name, somebody else sent it, or it is a routine or a wake", async () => {
  const cases: Array<(h: ReturnType<typeof harness>) => void> = [
    (h) => (say(h, "msg_p", 1, "person", PERSON, 1000, false), run(h, { kind: "message", messageId: "msg_p", from: PERSON })),
    (h) => (press(h, "msg_p", 1, OTHER), run(h, { kind: "message", messageId: "msg_p", from: PERSON })),
    (h) => (say(h, "msg_p", 1, "agent", "agt_else"), run(h, { kind: "message", messageId: "msg_p", from: PERSON })),
    (h) => (press(h, "msg_p", 1), run(h, { kind: "message", messageId: "msg_p", from: PERSON, routine: true })),
    (h) => (press(h, "msg_p", 1), run(h, { kind: "wake", messageId: "msg_p", from: PERSON })),
  ];
  for (const [i, make] of cases.entries()) {
    const h = harness();
    make(h);
    const out = (await H["engine.turn.asked_by"](agentCtx(h), {})) as { askedBy?: unknown; answeredBy?: unknown };
    assert.equal(out.askedBy, undefined, `${i}`);
    assert.equal(out.answeredBy, undefined, `${i}`);
  }
});

test("a pressed answer read together with somebody else's message answers for nobody", async () => {
  for (const [who, answered] of [[OTHER, undefined], [PERSON, PERSON]] as const) {
    const h = harness();
    say(h, "msg_w", 1, "person", who);
    press(h, "msg_p", 2);
    const line = (messageId: string, from: string): number =>
      H["engine.turn.enqueue"](h.server, { threadId: T, agentId: A, kind: "message", messageId, from }).qseq;
    const waited = line("msg_w", who);
    const q = run(h, { kind: "message", messageId: "msg_p", from: PERSON });
    h.ctx.db.run("UPDATE engine_thread_queue SET state = 'consumed', folded_into = ? WHERE qseq = ?", q, waited);
    assert.equal(((await H["engine.turn.asked_by"](agentCtx(h), {})) as { answeredBy?: string }).answeredBy, answered);
  }
});

test("of the messages in their name only the ones they typed or pressed are theirs", async () => {
  const h = harness();
  say(h, "msg_typed", 1, "person", PERSON);
  press(h, "msg_pressed", 2);
  say(h, "msg_job", 3, "person", PERSON, 1000, false);
  say(h, "msg_omar", 4, "person", OTHER);
  const me = { ...h.ctx, principal: { kind: "person" as const, id: PERSON } };
  const ask = { threadId: T, agentId: A };
  assert.deepEqual((await rootAndTyped(me, { ...ask, messageIds: ["msg_typed", "msg_pressed", "msg_job", "msg_omar", "msg_none"] })).typed.sort(), ["msg_pressed", "msg_typed"]);
  assert.deepEqual((await rootAndTyped(me, ask)).typed, []);
});

test("the words asked for are those the person typed to start the turn, and none once anything was steered in", async () => {
  const ask = { threadId: T, agentId: A, person: PERSON };
  const h = harness();
  say(h, "msg_p", 1, "person", PERSON);
  run(h, { kind: "message", messageId: "msg_p", from: PERSON });
  assert.deepEqual((await askedWords(h.ctx, ask)).words, ["x"]);
  assert.deepEqual((await askedWords(h.ctx, { ...ask, person: OTHER })).words, []);
  for (const row of [{ routine: true, kind: "message" as const }, { kind: "wake" as const }, { kind: "handoff" as const }]) {
    const k = harness();
    say(k, "msg_p", 1, "person", PERSON);
    run(k, { ...row, messageId: "msg_p", from: PERSON });
    assert.deepEqual((await askedWords(k.ctx, ask)).words, [], JSON.stringify(row));
  }
  h.ctx.db.run("UPDATE engine_typed_message SET card = 1 WHERE message_id = 'msg_p'");
  assert.deepEqual((await askedWords(h.ctx, ask)).words, [], "an answer on a card");
  h.ctx.db.run("UPDATE engine_typed_message SET card = 0 WHERE message_id = 'msg_p'");
  say(h, "msg_s", 2, "person", PERSON);
  const q = (await H["engine.turn.asked_by"](agentCtx(h), {}), h.ctx.db.all("SELECT qseq FROM engine_thread_queue WHERE state = 'running'")[0] as { qseq: number }).qseq;
  const { qseq } = H["engine.turn.enqueue"](h.server, { threadId: T, agentId: A, kind: "message", messageId: "msg_s", from: PERSON });
  h.ctx.db.run("UPDATE engine_thread_queue SET state = 'consumed', steer = 1, folded_into = ? WHERE qseq = ?", q, qseq);
  assert.deepEqual((await askedWords(h.ctx, ask)).words, []);
});
