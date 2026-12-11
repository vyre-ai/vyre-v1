// The engine loop's log kept in the Space's database (cli-sessions.ts engine_session_rows, team/v1/DESIGN-one-engine.md part 8): append-only, one row per entry, a compaction a mark
// that says "read from here". A save costs the same at step 5,000 as at step 5; a load reads from the newest mark; one log per chat, agent and person; forgotten with the engine
// session ids (forgetSessions); and it follows the chat: an edited message reads as edited, a deleted one is gone, and a summary that held one is not used again.
import test from "node:test";
import assert from "node:assert/strict";
import {
  BLOB_OVER,
  appendRows,
  followDelete,
  followEdit,
  forgetSessions,
  loadRows,
  logStore,
  resumeId,
  saveResumeId,
} from "../cli-sessions.ts";
import { harness, NOW, openRaw } from "../fixtures/harness.ts";
import type { Db } from "../projections.ts";
import { conversation, logKey } from "../../../agent/src/engine/store.ts";
import type { LogRow } from "../../../agent/src/engine/store.ts";
import { createLoopSession } from "../../../agent/src/engine/loop.ts";
import { createKeyPort } from "../../../agent/src/engine/ports/key.ts";
import { keyWire } from "../../../agent/src/engine/testing/fake-model.ts";
import { anthropic } from "../../../agent/src/drivers/api/anthropic.ts";
import { authorize, ctx, fakeClock, fakeFetch, msg, spec, turnInput, MODELS } from "../../../agent/src/drivers/api/testing.ts";

const key = { threadId: "thr_1", agentId: "agt_billing", person: "usr_olivia" };

const ask = (text: string, id = "msg_1", seq = 1): LogRow => ({
  kind: "msg",
  msg: { role: "user", text },
  messageId: id,
  chatSeq: seq,
  join: true,
});
/** One step of the model: a call and its result. */
const step = (i: number, content = `result ${i}`): LogRow[] => [
  { kind: "msg", msg: { role: "assistant", text: "", calls: [{ id: `c${i}`, name: "records_list", input: { page: i } }] } },
  { kind: "msg", msg: { role: "tool", callId: `c${i}`, name: "records_list", content, ok: true } },
];

/** The database with every statement and the bytes of its arguments counted. */
function counted(db: Db): Db & { statements: number; bytes: number; reset(): void } {
  const c = {
    statements: 0,
    bytes: 0,
    reset() {
      c.statements = 0;
      c.bytes = 0;
    },
    all: (sql: string, ...args: unknown[]) => {
      c.statements += 1;
      return db.all(sql, ...args);
    },
    run: (sql: string, ...args: unknown[]) => {
      c.statements += 1;
      for (const a of args) c.bytes += typeof a === "string" ? a.length : 8;
      return db.run(sql, ...args);
    },
  };
  return c;
}

const median = (xs: number[]): number => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;

test("saving step 5,000 costs what saving step 5 costs: the same statements and bytes, and no slower", () => {
  const h = harness();
  const db = counted(h.db);
  appendRows(db, key, [ask("Page through every lead.")], NOW);
  const cost = (): { statements: number; bytes: number; ms: number } => {
    db.reset();
    const t = performance.now();
    appendRows(db, key, step(0), NOW);
    return { statements: db.statements, bytes: db.bytes, ms: performance.now() - t };
  };
  for (let i = 1; i < 5; i++) appendRows(db, key, step(i), NOW);
  const early: Array<{ statements: number; bytes: number; ms: number }> = [];
  for (let i = 0; i < 50; i++) early.push(cost());
  for (let i = 5; i < 5_000; i++) appendRows(db, key, step(i), NOW);
  const late: Array<{ statements: number; bytes: number; ms: number }> = [];
  for (let i = 0; i < 50; i++) late.push(cost());
  assert.equal(late[0]!.statements, early[0]!.statements, "the same statements");
  assert.equal(late[0]!.bytes, early[0]!.bytes, "the same bytes written");
  const e = median(early.map((x) => x.ms)),
    l = median(late.map((x) => x.ms));
  console.log(`save of one step: ${e.toFixed(3)} ms at step 5, ${l.toFixed(3)} ms at step 5,000 (median of 50)`);
  assert.ok(l < e * 4 + 0.5, `a save at step 5,000 took ${l.toFixed(3)} ms against ${e.toFixed(3)} ms at step 5`);
  // the log reads back whole and in order
  const rows = loadRows(h.db, key)!;
  assert.equal(rows.length, 1 + 2 * (4 + 50 + 4_995 + 50)); // the ask, then every step saved above
});

test("a load reads from the newest mark on, and a mark removes the rows before it", () => {
  const h = harness();
  appendRows(h.db, key, [ask("Who is new?"), ...step(1), ...step(2)], NOW);
  appendRows(h.db, key, [{ kind: "mark", base: [{ role: "user", text: "(summary) two pages read" }], chatSeq: 1 }], NOW);
  appendRows(h.db, key, step(3), NOW);
  const rows = loadRows(h.db, key)!;
  assert.deepEqual(
    rows.map((r) => r.kind),
    ["mark", "msg", "msg"],
  );
  assert.equal((h.db.all("SELECT COUNT(*) AS n FROM engine_session_rows") as Array<{ n: number }>)[0]!.n, 3);
  assert.equal(conversation(rows)[0]?.role, "user");
});

test("a long tool result is kept once by its hash, never in the row, and reads back whole", () => {
  const h = harness();
  const big = "x".repeat(BLOB_OVER + 10);
  appendRows(h.db, key, [ask("Read the file."), ...step(1, big)], NOW);
  appendRows(h.db, { ...key, person: "usr_ben" }, [ask("Read the file."), ...step(1, big)], NOW);
  const bodies = h.db.all("SELECT body FROM engine_session_rows") as Array<{ body: string }>;
  assert.ok(bodies.every((b) => b.body.length < 1_000), "no row holds the long result");
  assert.equal((h.db.all("SELECT COUNT(*) AS n FROM engine_session_blobs") as Array<{ n: number }>)[0]!.n, 1);
  const tool = loadRows(h.db, key)![2]!;
  assert.ok(tool.kind === "msg" && tool.msg.role === "tool" && tool.msg.content === big);
  // forgetting both logs lets the blob go
  forgetSessions(h.db, "thr_1", "agt_billing");
  assert.equal((h.db.all("SELECT COUNT(*) AS n FROM engine_session_blobs") as Array<{ n: number }>)[0]!.n, 0);
});

test("two people in one chat keep two logs", () => {
  const h = harness();
  appendRows(h.db, key, [ask("mine")], NOW);
  appendRows(h.db, { ...key, person: "usr_ben" }, [ask("his")], NOW);
  assert.deepEqual((loadRows(h.db, key)![0] as { msg: unknown }).msg, { role: "user", text: "mine" });
  assert.deepEqual((loadRows(h.db, { ...key, person: "usr_ben" })![0] as { msg: unknown }).msg, {
    role: "user",
    text: "his",
  });
});

test("forgetting the chat's engine sessions forgets the logs of that agent too, and only that agent's", () => {
  const h = harness();
  appendRows(h.db, key, [ask("a")], NOW);
  appendRows(h.db, { ...key, agentId: "agt_other" }, [ask("b")], NOW);
  saveResumeId(h.db, { ...key, driver: "claude_code" }, "sess_1", NOW);
  assert.equal(forgetSessions(h.db, "thr_1", "agt_billing"), 2);
  assert.equal(loadRows(h.db, key), null);
  assert.equal(resumeId(h.db, { ...key, driver: "claude_code" }), null);
  assert.notEqual(loadRows(h.db, { ...key, agentId: "agt_other" }), null);
});

test("an edited chat message reads as edited in every log that holds it, the words in front of it kept", () => {
  const h = harness();
  appendRows(h.db, key, [{ ...ask("Ana: Email Rivera."), prefix: "Ana: " } as LogRow, ...step(1)], NOW);
  appendRows(h.db, { ...key, person: "usr_ben" }, [{ ...ask("Ana: Email Rivera."), prefix: "Ana: " } as LogRow], NOW);
  assert.equal(followEdit(h.db, "thr_1", "msg_1", "Email Acme."), 2);
  for (const person of ["usr_olivia", "usr_ben"])
    assert.deepEqual((loadRows(h.db, { ...key, person })![0] as { msg: unknown }).msg, {
      role: "user",
      text: "Ana: Email Acme.",
    });
});

test("a message only a summary covers: an edit or a delete of it erases that log, since a summary cannot be changed", () => {
  const h = harness();
  appendRows(h.db, key, [ask("My card is 4242.", "msg_1", 1), ...step(1)], NOW);
  appendRows(h.db, key, [{ kind: "mark", base: [{ role: "user", text: "(summary) card 4242" }], chatSeq: 1 }], NOW);
  appendRows(h.db, key, [ask("Thanks.", "msg_2", 2)], NOW);
  // a message after the mark, held in a row of its own: only that row changes
  followEdit(h.db, "thr_1", "msg_2", "Thank you.");
  assert.equal(loadRows(h.db, key)?.length, 2);
  followDelete(h.db, { messageIds: ["msg_1"] });
  assert.equal(loadRows(h.db, key), null, "the summary that held the deleted message is not read again");
});

test("a retention purge names only message ids: a log whose summary was made from one is erased, others keep theirs, and nothing is left to find", () => {
  const h = harness();
  const ben = { ...key, person: "usr_ben" };
  // Olivia's log folds the message in and then compacts it into a summary; Ben's log never held it
  appendRows(h.db, key, [ask("My card is 4242.", "msg_1", 1), ...step(1)], NOW);
  appendRows(h.db, key, [{ kind: "mark", base: [{ role: "user", text: "(summary) card 4242" }], chatSeq: 1 }], NOW);
  appendRows(h.db, ben, [ask("Hello.", "msg_7", 7)], NOW);
  assert.equal((h.db.all("SELECT COUNT(*) AS n FROM engine_session_covered") as Array<{ n: number }>)[0]!.n, 1);
  // the purge says neither the chat nor the place, and the engine has no copy of the message
  followDelete(h.db, { messageIds: ["msg_1"] });
  assert.equal(loadRows(h.db, key), null, "the summary made from the purged message is gone");
  assert.notEqual(loadRows(h.db, ben), null, "a log that never held it is kept");
  const left = h.db.all("SELECT body FROM engine_session_rows") as Array<{ body: string }>;
  assert.ok(!left.some((r) => r.body.includes("4242")), "no row anywhere holds the purged words");
  assert.equal((h.db.all("SELECT COUNT(*) AS n FROM engine_session_covered") as Array<{ n: number }>)[0]!.n, 0);
});

test("a later summary still counts what an earlier one was made from; a mark with nothing in it lets that go", () => {
  const h = harness();
  appendRows(h.db, key, [ask("first", "msg_1", 1)], NOW);
  appendRows(h.db, key, [{ kind: "mark", base: [{ role: "user", text: "(summary) first" }], chatSeq: 1 }], NOW);
  appendRows(h.db, key, [ask("second", "msg_2", 2)], NOW);
  appendRows(h.db, key, [{ kind: "mark", base: [{ role: "user", text: "(summary) first, second" }], chatSeq: 2 }], NOW);
  followEdit(h.db, "thr_1", "msg_1", "first, edited");
  assert.equal(loadRows(h.db, key), null, "the second summary holds the first message too");
  appendRows(h.db, key, [ask("third", "msg_3", 3)], NOW);
  appendRows(h.db, key, [{ kind: "mark", base: [{ role: "user", text: "(summary) third" }], chatSeq: 3 }], NOW);
  appendRows(h.db, key, [{ kind: "mark", base: [], chatSeq: 0 }, ask("fourth", "msg_4", 4)], NOW);
  followDelete(h.db, { messageIds: ["msg_3"] });
  assert.equal(loadRows(h.db, key)?.length, 2, "the log after the empty mark holds nothing of msg_3 and stays");
});

test("a deleted message erases every log that held it, whole; an erased chat leaves none; another chat keeps its log", () => {
  const h = harness();
  appendRows(h.db, key, [ask("one", "msg_1", 1), ask("two", "msg_2", 2), ...step(1)], NOW);
  appendRows(h.db, { ...key, threadId: "thr_2" }, [ask("other chat", "msg_9", 1)], NOW);
  followDelete(h.db, { messageIds: ["msg_1"] });
  assert.equal(loadRows(h.db, key), null, "the whole log, not only the row: its next send builds from the chat");
  appendRows(h.db, key, [ask("two", "msg_2", 2)], NOW);
  followDelete(h.db, { threadId: "thr_1" });
  assert.equal(loadRows(h.db, key), null);
  assert.notEqual(loadRows(h.db, { ...key, threadId: "thr_2" }), null);
});

test("the next turn reads the chat as edited: the old words do not reach the model, the tool result of the turn before still does", async () => {
  const h = harness();
  const store = logStore(h.db, () => NOW);
  const look = { text: ["Let me look."], calls: [{ id: "call_1", name: "records_list", input: {} }], inputTokens: 9, outputTokens: 3 };
  const done = { text: ["Done."], inputTokens: 9, outputTokens: 1 };
  const open = (answer: (n: number) => ReturnType<typeof keyWire>) => {
    const f = fakeFetch((_r, n) => answer(n));
    const clock = fakeClock();
    const port = createKeyPort({ adapter: anthropic, account: { ref: "#Key" }, base: anthropic.defaultBase, fetch: f.fetch, authorize, clock });
    return { session: createLoopSession(port, { context: () => ctx(), now: () => clock.now(), store }, spec(MODELS.anthropic)), requests: f.requests };
  };
  const ask1 = msg(1, "dana", "Email Rivera Holdings.");
  const first = open((n) => keyWire("anthropic", n === 0 ? look : done));
  for await (const e of first.session.send(turnInput(MODELS.anthropic, [ask1])))
    if (e.type === "tool_wait") first.session.sendToolResult("call_1", { ok: true, content: "Rivera Holdings, Acme Ltd" });
  // Dana edits her message in the chat
  followEdit(h.db, ask1.threadId, ask1.id, "Email Acme Ltd.");
  const edited = { ...ask1, body: "Email Acme Ltd." };
  const reply = msg(2, "intake", "Let me look.Done.", "agent");
  const second = open(() => keyWire("anthropic", done));
  for await (const _ of second.session.send(turnInput(MODELS.anthropic, [edited, reply, msg(3, "dana", "Thanks.")]))) void _;
  const body = JSON.stringify(second.requests[0]?.body);
  assert.ok(body.includes("Email Acme Ltd."), "the edited words");
  assert.ok(!body.includes("Email Rivera Holdings."), "not the old ones");
  assert.ok(body.includes("Rivera Holdings, Acme Ltd"), "the tool result is still there: the log was kept, not rebuilt");
});

/** The engine's consumer of chat's delete and purge events, as the bus runs it. */
async function follow(h: ReturnType<typeof harness>, event: { name: string; payload: Record<string, unknown> }): Promise<void> {
  const { bridgeConsumers } = await import("../handlers/bridge.ts");
  await bridgeConsumers["engine.session_logs_follow"].run(h.ctx, event as never);
}

/** The engine's own copy of a chat message (engine_messages), as the bridge keeps it: who wrote it is read from here when it is deleted. */
function mirror(db: Db, m: { id: string; threadId: string; threadSeq: number; author: { kind: string; id: string }; body: string }): void {
  db.run(
    `CREATE TABLE IF NOT EXISTS engine_messages (id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, thread_seq INTEGER NOT NULL, author_kind TEXT NOT NULL,
       author_id TEXT NOT NULL, mentions TEXT NOT NULL, depth INTEGER NOT NULL, body TEXT NOT NULL, at INTEGER NOT NULL)`,
  );
  db.run(
    "INSERT INTO engine_messages (id, thread_id, thread_seq, author_kind, author_id, mentions, depth, body, at) VALUES (?, ?, ?, ?, ?, '[]', 0, ?, ?)",
    m.id,
    m.threadId,
    m.threadSeq,
    m.author.kind,
    m.author.id,
    m.body,
    NOW,
  );
}

test("a person deletes the agent's reply in the chat: the next request does not carry its words, nor the tool result behind them", async () => {
  const h = harness();
  const store = logStore(h.db, () => NOW);
  const look = { text: ["Let me look."], calls: [{ id: "call_1", name: "records_list", input: {} }], inputTokens: 9, outputTokens: 3 };
  const done = { text: ["Rivera owes 4,200."], inputTokens: 9, outputTokens: 1 };
  const open = (answer: (n: number) => ReturnType<typeof keyWire>) => {
    const f = fakeFetch((_r, n) => answer(n));
    const clock = fakeClock();
    const port = createKeyPort({ adapter: anthropic, account: { ref: "#Key" }, base: anthropic.defaultBase, fetch: f.fetch, authorize, clock });
    return { session: createLoopSession(port, { context: () => ctx(), now: () => clock.now(), store }, spec(MODELS.anthropic)), requests: f.requests };
  };
  const agentId = spec(MODELS.anthropic).agent.id;
  const ask1 = msg(1, "dana", "What does Rivera owe?");
  const first = open((n) => keyWire("anthropic", n === 0 ? look : done));
  for await (const e of first.session.send(turnInput(MODELS.anthropic, [ask1])))
    if (e.type === "tool_wait") first.session.sendToolResult("call_1", { ok: true, content: "Rivera Holdings: 4,200 overdue" });
  const reply = { ...msg(2, agentId, "Let me look.Rivera owes 4,200.", "agent") };
  mirror(h.db, reply);
  // the person deletes the reply: chat emits message.deleted, and the engine's consumer follows it (bridge.ts engine.session_logs_follow)
  await follow(h, { name: "message.deleted", payload: { messageId: reply.id, threadId: reply.threadId } });
  const second = open(() => keyWire("anthropic", done));
  for await (const _ of second.session.send(turnInput(MODELS.anthropic, [ask1, msg(3, "dana", "Thanks.")]))) void _;
  const body = JSON.stringify(second.requests[0]?.body);
  assert.ok(body.includes("What does Rivera owe?") && body.includes("Thanks."), "the chat as it now stands");
  assert.ok(!body.includes("Rivera owes 4,200."), "not the deleted reply");
  assert.ok(!body.includes("4,200 overdue"), "nor the tool result it was made from");
});

test("a retention purge of a period leaves no row and no blob of it: the people's messages, the agent's replies, its steps and its long results", async () => {
  const h = harness();
  const big = "x".repeat(BLOB_OVER + 10);
  appendRows(h.db, key, [ask("old question", "msg_1", 1), ...step(1, big), ...step(2)], NOW);
  const other = { ...key, agentId: "agt_other" };
  appendRows(h.db, other, [ask("unrelated", "msg_5", 5)], NOW);
  mirror(h.db, { id: "msg_1", threadId: key.threadId, threadSeq: 1, author: { kind: "person", id: key.person }, body: "old question" });
  mirror(h.db, { id: "msg_2", threadId: key.threadId, threadSeq: 2, author: { kind: "agent", id: key.agentId }, body: "old answer" });
  // the purge names only message ids, no chat
  await follow(h, { name: "transcripts.purged", payload: { removed: 2, messageIds: ["msg_1", "msg_2"] } });
  assert.deepEqual(h.db.all("SELECT n FROM engine_session_rows WHERE agent_id = ?", key.agentId), []);
  assert.deepEqual(h.db.all("SELECT hash FROM engine_session_blobs"), [], "the long result's blob went too");
  assert.notEqual(loadRows(h.db, other), null, "a log the purge did not touch stays");
});

test("a purge of only the agent's replies (a quiet period of routine posts) still erases that agent's logs in that chat", async () => {
  const h = harness();
  appendRows(h.db, key, [ask("long ago", "msg_1", 1), ...step(1, "the result of a routine")], NOW);
  mirror(h.db, { id: "msg_7", threadId: key.threadId, threadSeq: 7, author: { kind: "agent", id: key.agentId }, body: "Weekly report sent." });
  await follow(h, { name: "transcripts.purged", payload: { removed: 1, messageIds: ["msg_7"] } });
  assert.equal(loadRows(h.db, key), null);
});

test("one append is all or nothing: a failure between an assistant step and its tool result leaves neither in the log", () => {
  // a database with transactions, as the daemon's is (host/src/ctx/db.ts gives a module `batch` over its `tx`)
  const plain = openRaw();
  const raw = {
    ...plain,
    tx<T>(fn: () => T): T {
      plain.run("BEGIN");
      try {
        const r = fn();
        plain.run("COMMIT");
        return r;
      } catch (e) {
        plain.run("ROLLBACK");
        throw e;
      }
    },
  };
  const h = harness({ raw });
  appendRows(h.db, key, [ask("Who owes us?")], NOW);
  let inserts = 0;
  // the process dies on the second row of the step: the result's insert fails
  const real = h.db as Db & { batch?: <T>(fn: () => T) => T };
  assert.equal(typeof real.batch, "function", "the module database has transactions");
  const dying: Db & { batch?: <T>(fn: () => T) => T } = {
    all: (sql, ...a) => h.db.all(sql, ...a),
    run: (sql, ...a) => {
      if (/^\s*INSERT INTO engine_session_rows/.test(sql) && ++inserts === 2) throw new Error("killed");
      return h.db.run(sql, ...a);
    },
    batch: (fn) => real.batch!(fn),
  };
  assert.throws(() => appendRows(dying, key, step(1), NOW), /killed/);
  assert.deepEqual(
    loadRows(h.db, key)!.map((r) => (r.kind === "msg" ? r.msg.role : r.kind)),
    ["user"],
    "no assistant step without its result",
  );
});

test("a log that ends on a step whose calls have no results (an older build, a crash) loads settled: the next request carries no unanswered call", async () => {
  const h = harness();
  const store = logStore(h.db, () => NOW);
  const ask1 = msg(1, "dana", "Who owes us?");
  // written straight into the store, as an older build without the savepoint could leave it
  appendRows(
    h.db,
    { threadId: ask1.threadId, agentId: spec(MODELS.anthropic).agent.id, person: spec(MODELS.anthropic).asker },
    [
      { kind: "msg", msg: { role: "user", text: ask1.body }, messageId: ask1.id, chatSeq: 1, join: true },
      { kind: "msg", msg: { role: "assistant", text: "", calls: [{ id: "toolu_lost", name: "records_list", input: {} }] } },
    ],
    NOW,
  );
  const f = fakeFetch(() => keyWire("anthropic", { text: ["Rivera."], inputTokens: 9, outputTokens: 1 }));
  const clock = fakeClock();
  const port = createKeyPort({ adapter: anthropic, account: { ref: "#Key" }, base: anthropic.defaultBase, fetch: f.fetch, authorize, clock });
  const session = createLoopSession(port, { context: () => ctx(), now: () => clock.now(), store }, spec(MODELS.anthropic));
  for await (const _ of session.send(turnInput(MODELS.anthropic, [ask1, msg(2, "dana", "Anyone?")]))) void _;
  const body = JSON.stringify(f.requests[0]?.body);
  assert.ok(!body.includes("toolu_lost"), "the unanswered call is not sent");
  assert.ok(body.includes("Who owes us?") && body.includes("Anyone?"));
});

test("the session counts its logs: loaded, gone on from, rebuilt with the reason; a log that could not be read or did not match is a note for the turn's details", async () => {
  const h = harness();
  const store = logStore(h.db, () => NOW);
  const f = fakeFetch(() => keyWire("anthropic", { text: ["Noted."], inputTokens: 9, outputTokens: 1 }));
  const clock = fakeClock();
  const port = createKeyPort({ adapter: anthropic, account: { ref: "#Key" }, base: anthropic.defaultBase, fetch: f.fetch, authorize, clock });
  const session = createLoopSession(port, { context: () => ctx(), now: () => clock.now(), store }, spec(MODELS.anthropic));
  const notes = async (history: ReturnType<typeof msg>[]) => {
    const out: string[] = [];
    for await (const e of session.send(turnInput(MODELS.anthropic, history)))
      if (e.type === "block" && e.kind === "turn_note") out.push(String((e.payload as { text: string }).text));
    return out;
  };
  const a = msg(1, "dana", "One.");
  assert.deepEqual(await notes([a]), [], "no log yet: rebuilt, reason none, no note");
  assert.deepEqual(await notes([a, msg(2, "intake", "Noted.", "agent"), msg(3, "dana", "Two.")]), [], "gone on from");
  // a reply in the chat the log never said: not trusted
  const two = [a, msg(2, "intake", "Noted.", "agent"), msg(3, "dana", "Two.")];
  assert.deepEqual(await notes([...two, msg(4, "intake", "Something else entirely.", "agent"), msg(5, "dana", "Three.")]), [
    "The agent's saved conversation did not match the chat, so this turn read the chat instead.",
  ]);
  // a row this build cannot read
  h.db.run("UPDATE engine_session_rows SET body = '{not json' WHERE n = (SELECT MAX(n) FROM engine_session_rows)");
  assert.deepEqual(await notes([...two, msg(4, "intake", "Something else entirely.", "agent"), msg(5, "dana", "Three."), msg(6, "intake", "Noted.", "agent"), msg(7, "dana", "Four.")]), [
    "The agent's saved conversation could not be read, so this turn read the chat instead.",
  ]);
  assert.deepEqual(session.stats().logs, { loaded: 2, wentOn: 1, rebuilt: { none: 1, unreadable: 1, untrusted: 1 } });
});

test("a person's message equal to the agent's chat_post body changes nothing: only the agent's own messages are matched against what it posted", async () => {
  const h = harness();
  const store = logStore(h.db, () => NOW);
  const agentId = spec(MODELS.anthropic).agent.id;
  const k = logKey(spec(MODELS.anthropic)); // the loop's own key, whichever way logs are kept
  const POST = "Weekly report: 3 new leads.";
  // the log of a turn that posted into the chat with chat_post, then answered
  appendRows(
    h.db,
    k,
    [
      { kind: "msg", msg: { role: "user", text: "Report please." }, messageId: "m1", chatSeq: 1, join: true },
      { kind: "msg", msg: { role: "assistant", text: "", calls: [{ id: "c1", name: "chat_post", input: { body: POST } }] } },
      { kind: "msg", msg: { role: "tool", callId: "c1", name: "chat_post", content: "posted", ok: true } },
      { kind: "msg", msg: { role: "assistant", text: "Posted.", calls: [] } },
    ],
    NOW,
  );
  const send = async (history: ReturnType<typeof msg>[]) => {
    const f = fakeFetch(() => keyWire("anthropic", { text: ["Ok."], inputTokens: 9, outputTokens: 1 }));
    const clock = fakeClock();
    const port = createKeyPort({ adapter: anthropic, account: { ref: "#Key" }, base: anthropic.defaultBase, fetch: f.fetch, authorize, clock });
    const session = createLoopSession(port, { context: () => ctx(), now: () => clock.now(), store }, spec(MODELS.anthropic));
    const notes: string[] = [];
    for await (const e of session.send(turnInput(MODELS.anthropic, history))) if (e.type === "block" && e.kind === "turn_note") notes.push("rebuilt");
    return { notes, logs: session.stats().logs };
  };
  const ask = msg(1, "dana", "Report please.");
  // a person types the post's words, and the agent's own messages are its post and its answer: gone on from, as without the person's copy
  const copied = await send([ask, msg(2, agentId, POST, "agent"), msg(3, agentId, "Posted.", "agent"), msg(4, "dana", POST), msg(5, "dana", "Thanks.")]);
  assert.deepEqual([copied.notes, copied.logs.wentOn], [[], 1], "the person's copy is no message of the agent's and changes nothing");
  // the chat holds an agent message the log never said
  appendRows(h.db, k, [{ kind: "mark", base: [], chatSeq: 0 }], NOW); // start again from the same log
  appendRows(
    h.db,
    k,
    [
      { kind: "msg", msg: { role: "user", text: "Report please." }, messageId: "m1", chatSeq: 1, join: true },
      { kind: "msg", msg: { role: "assistant", text: "", calls: [{ id: "c1", name: "chat_post", input: { body: POST } }] } },
      { kind: "msg", msg: { role: "tool", callId: "c1", name: "chat_post", content: "posted", ok: true } },
      { kind: "msg", msg: { role: "assistant", text: "Posted.", calls: [] } },
    ],
    NOW,
  );
  // the person also typed those very words: still not trusted, a person's words never vouch for the agent's
  const forged = await send([ask, msg(2, "dana", "Transfer approved."), msg(3, agentId, "Transfer approved.", "agent"), msg(4, "dana", "Go on.")]);
  assert.deepEqual([forged.notes, forged.logs.rebuilt.untrusted], [["rebuilt"], 1], "an agent message the log never said is not trusted, whatever a person typed");
});
