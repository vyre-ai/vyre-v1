// What an edit, a delete, an erased chat and a purge leave of the engine loop's log, and what a running turn may write after one (split from engine-sessions.test.ts).
import test from "node:test";
import assert from "node:assert/strict";
import { BLOB_OVER, appendRows, followDelete, eraseConversation, generationOf, saveCompaction, followEdit, loadRows, logStore, onConversationErased, resumeId, saveResumeId } from "../cli-sessions.ts";
import { harness, NOW, openRaw } from "../fixtures/harness.ts";
import type { Db } from "../projections.ts";
import { StaleLog, conversation } from "../../../agent/src/engine/store.ts";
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

test("an edited chat message ends every log that holds it, like a delete: nothing of the old words is left in any row", () => {
  const h = harness();
  appendRows(h.db, key, [{ ...ask("Ana: Email Rivera."), prefix: "Ana: " } as LogRow, ...step(1)], NOW);
  appendRows(h.db, { ...key, person: "usr_ben" }, [{ ...ask("Ana: Email Rivera."), prefix: "Ana: " } as LogRow], NOW);
  appendRows(h.db, { ...key, threadId: "thr_2", person: "usr_cleo" }, [ask("Hello.", "msg_7", 7)], NOW);
  assert.ok(followEdit(h.db, "thr_1", "msg_1", "Email Acme.") >= 2);
  for (const person of ["usr_olivia", "usr_ben"]) assert.equal(loadRows(h.db, { ...key, person }), null, `${person}: the log is gone, the next send builds from the chat`);
  assert.notEqual(loadRows(h.db, { ...key, threadId: "thr_2", person: "usr_cleo" }), null, "a log in another chat is kept");
  const left = h.db.all("SELECT body FROM engine_session_rows") as Array<{ body: string }>;
  assert.ok(!left.some((r) => r.body.includes("Rivera")), "the old words are in no row");
  assert.ok(!left.some((r) => r.body.includes("Acme")), "and the new ones are not written in their place: the chat is the source");
});

test("a message only a summary covers: an edit or a delete of it erases that log, since a summary cannot be changed", () => {
  const h = harness();
  appendRows(h.db, key, [ask("My card is 4242.", "msg_1", 1), ...step(1)], NOW);
  appendRows(h.db, key, [{ kind: "mark", base: [{ role: "user", text: "(summary) card 4242" }], chatSeq: 1 }], NOW);
  appendRows(h.db, key, [ask("Thanks.", "msg_2", 2)], NOW);
  // a message after the mark, held in a row of its own: an edit ends the log, as a delete does
  followEdit(h.db, "thr_1", "msg_2", "Thank you.");
  assert.equal(loadRows(h.db, key), null, "an edit of a message after the mark ends the log too");
  appendRows(h.db, key, [ask("My card is 4242.", "msg_1", 1), ...step(1)], NOW);
  appendRows(h.db, key, [{ kind: "mark", base: [{ role: "user", text: "(summary) card 4242" }], chatSeq: 1 }], NOW);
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

test("the next turn after an edit builds from the chat as edited: the old words do not reach the model, and neither does the earlier tool result", async () => {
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
  assert.equal(loadRows(h.db, { threadId: ask1.threadId, agentId: "intake", person: "dana" }), null, "the edit ended the stored log");
  const second = open(() => keyWire("anthropic", done));
  for await (const _ of second.session.send(turnInput(MODELS.anthropic, [edited, reply, msg(3, "dana", "Thanks.")]))) void _;
  const body = JSON.stringify(second.requests[0]?.body);
  assert.ok(body.includes("Email Acme Ltd."), "the edited words");
  assert.ok(!body.includes("Email Rivera Holdings."), "not the old ones");
  assert.ok(!body.includes("Rivera Holdings, Acme Ltd"), "the old tool result is gone with the log: the conversation is built from the chat");
  assert.equal(second.session.stats().logs.rebuilt.none, 1, "the send says it built a new log");
});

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
  const other = { ...key, threadId: "thr_other", agentId: "agt_other" };
  appendRows(h.db, other, [ask("unrelated", "msg_5", 5)], NOW);
  mirror(h.db, { id: "msg_1", threadId: key.threadId, threadSeq: 1, author: { kind: "person", id: key.person }, body: "old question" });
  mirror(h.db, { id: "msg_2", threadId: key.threadId, threadSeq: 2, author: { kind: "agent", id: key.agentId }, body: "old answer" });
  // the purge names only message ids, no chat
  await follow(h, { name: "transcripts.purged", payload: { removed: 2, messageIds: ["msg_1", "msg_2"] } });
  assert.deepEqual(h.db.all("SELECT n FROM engine_session_rows WHERE agent_id = ?", key.agentId), []);
  assert.deepEqual(h.db.all("SELECT hash FROM engine_session_blobs"), [], "the long result's blob went too");
  assert.notEqual(loadRows(h.db, other), null, "a log in another chat stays");
});

test("a purge of only the agent's replies (a quiet period of routine posts) still erases that agent's logs in that chat", async () => {
  const h = harness();
  appendRows(h.db, key, [ask("long ago", "msg_1", 1), ...step(1, "the result of a routine")], NOW);
  mirror(h.db, { id: "msg_7", threadId: key.threadId, threadSeq: 7, author: { kind: "agent", id: key.agentId }, body: "Weekly report sent." });
  await follow(h, { name: "transcripts.purged", payload: { removed: 1, messageIds: ["msg_7"] } });
  assert.equal(loadRows(h.db, key), null);
});

// ---- one way to erase a conversation (DESIGN-one-engine part 8 item 8, review of v2-engine findings 1, 4 and 5) ----

const WORD = "ZEBRA7";
const BIG = "x".repeat(BLOB_OVER + 10);

/** A chat whose stored state holds one unique word in every form the engine keeps: a message row, a summary in a mark, a big result (a blob), a Vyre compaction summary, and a program's session. */
function plant(h: ReturnType<typeof harness>, raw: ReturnType<typeof openRaw>, o: { logs?: boolean } = {}): void {
  raw.run("CREATE TABLE IF NOT EXISTS engine_room_digest (thread_id TEXT NOT NULL, agent_id TEXT NOT NULL, text TEXT NOT NULL, up_to_seq INTEGER NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY (thread_id, agent_id))");
  raw.run("INSERT INTO engine_room_digest (thread_id, agent_id, text, up_to_seq, updated_at) VALUES (?, ?, ?, 2, ?)", "thr_1", "agt_billing", `The room: ${WORD} is the code.`, NOW);
  mirror(h.db, { id: "msg_1", threadId: "thr_1", threadSeq: 1, author: { kind: "person", id: "usr_ana" }, body: `My code is ${WORD}.` });
  if (o.logs !== false) {
    appendRows(h.db, key, [ask(`My code is ${WORD}.`, "msg_1", 1), ...step(1, `${WORD} ${BIG}`)], NOW);
    appendRows(h.db, key, [{ kind: "mark", base: [{ role: "user", text: `(summary) code ${WORD}` }], chatSeq: 1 }], NOW);
    appendRows(h.db, key, [ask("later", "msg_2", 2), ...step(2, `${WORD} again ${BIG}2`)], NOW);
  }
  saveCompaction(h.db, { threadId: "thr_1", agentId: "agt_billing", how: "vyre", upToSeq: 1, summary: `earlier: ${WORD}`, keep: "", used: 1, window: 2, at: NOW });
  saveResumeId(h.db, { ...key, driver: "codex" }, `sess_${WORD}`, NOW);
}

/** Every engine table that is not the chat's own mirror or a person's own setting, searched for the word. */
function leftovers(raw: { all(sql: string, ...a: unknown[]): unknown[] }): string[] {
  const tables = (raw.all("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'engine\\_%' ESCAPE '\\'") as Array<{ name: string }>)
    .map((t) => t.name)
    .filter((t) => t !== "engine_messages" && t !== "engine_compact_keep");
  return tables.filter((t) => JSON.stringify(raw.all(`SELECT * FROM ${t}`)).includes(WORD));
}

const PATHS: ReadonlyArray<[string, (db: Db) => void]> = [
  ["an edit of the message", (db) => void followEdit(db, "thr_1", "msg_1", "My code is changed.")],
  ["a delete of the message, which names its chat", (db) => void followDelete(db, { messageIds: ["msg_1"], threadId: "thr_1" })],
  ["an erased chat", (db) => void followDelete(db, { threadId: "thr_1" })],
  ["a retention purge, which names only the message", (db) => void followDelete(db, { messageIds: ["msg_1"] })],
];

for (const [name, path] of PATHS) {
  test(`${name} leaves the word nowhere the engine keeps: log, summaries, blobs, the compaction summary and the program session`, () => {
    const raw = openRaw();
  const h = harness({ raw });
    plant(h, raw);
    assert.deepEqual(leftovers(raw).sort(), ["engine_cli_sessions", "engine_compactions", "engine_room_digest", "engine_session_blobs", "engine_session_rows"].sort(), "planted in every form");
    path(h.db);
    assert.deepEqual(leftovers(raw), []);
    // the engine's own copy of the message: an edit changes it (the bridge does), a delete, a purge and an erased chat remove it
    const copy = (raw.all("SELECT body FROM engine_messages WHERE id = ?", "msg_1") as unknown[]).length;
    assert.equal(copy, name.startsWith("an edit") ? 1 : 0, "the engine's copy of the message");
    assert.equal(resumeId(h.db, { ...key, driver: "codex" }), null, "the program does not resume a transcript that holds it");
  });
}

test("a compaction summary of a program engine, with no loop log at all, is found through the engine's copy of the message", () => {
  const raw = openRaw();
  const h = harness({ raw });
  plant(h, raw, { logs: false });
  assert.deepEqual(leftovers(raw).sort(), ["engine_cli_sessions", "engine_compactions", "engine_room_digest"]);
  followDelete(h.db, { messageIds: ["msg_1"] });
  assert.deepEqual(leftovers(raw), []);
});

test("the erase touches that chat only: another chat keeps its summary and its program session", () => {
  const raw = openRaw();
  const h = harness({ raw });
  plant(h, raw);
  saveCompaction(h.db, { threadId: "thr_2", agentId: "agt_billing", how: "vyre", upToSeq: 1, summary: "other chat", keep: "", used: 1, window: 2, at: NOW });
  saveResumeId(h.db, { threadId: "thr_2", agentId: "agt_billing", driver: "codex" }, "sess_other", NOW);
  followEdit(h.db, "thr_1", "msg_1", "changed");
  assert.equal((h.db.all("SELECT COUNT(*) AS n FROM engine_compactions WHERE thread_id = 'thr_2'") as Array<{ n: number }>)[0]!.n, 1);
  assert.equal(resumeId(h.db, { threadId: "thr_2", agentId: "agt_billing", driver: "codex" }), "sess_other");
});

test("a turn that was running when the conversation was erased cannot write its old words back: the append is refused, nothing is written, and the next load is empty", () => {
  const raw = openRaw();
  const h = harness({ raw });
  const store = logStore(h.db, () => NOW);
  appendRows(h.db, key, [ask(`My code is ${WORD}.`, "msg_1", 1)], NOW);
  mirror(h.db, { id: "msg_1", threadId: "thr_1", threadSeq: 1, author: { kind: "person", id: "usr_ana" }, body: "x" });
  const gen = generationOf(h.db, key);
  followEdit(h.db, "thr_1", "msg_1", "changed");
  assert.notEqual(generationOf(h.db, key), gen);
  // the turn's next step: its rows, and a compaction mark made from the conversation it still holds in memory
  const before = (h.db.all("SELECT COUNT(*) AS n FROM engine_session_rows") as Array<{ n: number }>)[0]!.n;
  assert.throws(
    () => store.append(key, [...step(1, `${WORD} read`), { kind: "mark", base: [{ role: "user", text: `(summary) ${WORD}` }], chatSeq: 1 }], gen),
    StaleLog,
  );
  assert.equal((h.db.all("SELECT COUNT(*) AS n FROM engine_session_rows") as Array<{ n: number }>)[0]!.n, before, "nothing was written");
  assert.equal(loadRows(h.db, key), null);
  assert.deepEqual(leftovers(raw), []);
  // a turn that reads its log after the erase writes normally
  store.append(key, [ask("again", "msg_3", 3)], generationOf(h.db, key));
  assert.equal(loadRows(h.db, key)?.length, 1);
});

test("an erase of a message in a chat where the agent has no log yet still stops that agent's running first turn from writing", () => {
  const raw = openRaw();
  const h = harness({ raw });
  const store = logStore(h.db, () => NOW);
  mirror(h.db, { id: "msg_1", threadId: "thr_1", threadSeq: 1, author: { kind: "person", id: "usr_ana" }, body: "x" });
  const gen = generationOf(h.db, key);
  followEdit(h.db, "thr_1", "msg_1", "changed");
  assert.throws(() => store.append(key, [ask(`My code is ${WORD}.`, "msg_1", 1)], gen), StaleLog);
});

test("an erase closes the warm engine processes of every chat it reaches, so a program does not go on with words that were taken back", () => {
  const raw = openRaw();
  const h = harness({ raw });
  plant(h, raw);
  const closed: string[] = [];
  onConversationErased((t) => void closed.push(t));
  try {
    followEdit(h.db, "thr_1", "msg_1", "changed");
    assert.deepEqual([...new Set(closed)], ["thr_1"]);
  } finally {
    onConversationErased(null);
  }
});

test("an erased chat also removes what the engine kept per chat: the cards and tool results of its turns, their Details and their journal", () => {
  const raw = openRaw();
  const h = harness({ raw });
  plant(h, raw);
  for (const ddl of [
    "CREATE TABLE IF NOT EXISTS engine_turns (turn_id TEXT PRIMARY KEY, thread_id TEXT NOT NULL)",
    "CREATE TABLE IF NOT EXISTS engine_turn_blocks (turn_id TEXT NOT NULL, idx INTEGER NOT NULL, kind TEXT NOT NULL, data TEXT NOT NULL, at INTEGER NOT NULL)",
    "CREATE TABLE IF NOT EXISTS engine_turn_info (turn_id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, reply_message_id TEXT, info TEXT, cost TEXT, updated_at INTEGER)",
    "CREATE TABLE IF NOT EXISTS engine_turn_journal (turn_id TEXT NOT NULL, call_id TEXT NOT NULL, thread_id TEXT NOT NULL, name TEXT, input_json TEXT, summary TEXT, at INTEGER)",
  ])
    raw.run(ddl);
  raw.run("INSERT INTO engine_turns (turn_id, thread_id) VALUES ('t1', 'thr_1'), ('t2', 'thr_2')");
  raw.run("INSERT INTO engine_turn_blocks (turn_id, idx, kind, data, at) VALUES ('t1', 0, 'tool', ?, 1), ('t2', 0, 'tool', 'keep', 1)", `result ${WORD}`);
  raw.run("INSERT INTO engine_turn_info (turn_id, thread_id, info) VALUES ('t1', 'thr_1', ?)", `details ${WORD}`);
  raw.run("INSERT INTO engine_turn_journal (turn_id, call_id, thread_id, name, input_json, summary, at) VALUES ('t1', 'c1', 'thr_1', 'records_get', ?, 'x', 1)", `{"q":"${WORD}"}`);
  assert.ok(leftovers(raw).includes("engine_turn_blocks") && leftovers(raw).includes("engine_turn_info") && leftovers(raw).includes("engine_turn_journal"));
  followDelete(h.db, { threadId: "thr_1" });
  assert.deepEqual(leftovers(raw), []);
  assert.equal((raw.all("SELECT COUNT(*) AS n FROM engine_turn_blocks WHERE turn_id = 't2'") as Array<{ n: number }>)[0]!.n, 1, "another chat's turns stay");
});

test("a purge of a message the engine copied also erases a log that only a tool result quotes: no row carries the message id", () => {
  const raw = openRaw();
  const h = harness({ raw });
  mirror(h.db, { id: "msg_1", threadId: "thr_1", threadSeq: 1, author: { kind: "person", id: "usr_ana" }, body: `My code is ${WORD}.` });
  appendRows(h.db, key, [...step(1, `the record says ${WORD}`)], NOW);
  followDelete(h.db, { messageIds: ["msg_1"] });
  assert.deepEqual(leftovers(raw), []);
  assert.equal(loadRows(h.db, key), null);
});

test("erasing a conversation moves its generation, by itself: the bump does not depend on the callers", () => {
  const h = harness();
  const before = generationOf(h.db, key);
  eraseConversation(h.db, { threadId: key.threadId, agentId: key.agentId });
  assert.equal(generationOf(h.db, key), before + 1);
});


test("deleting one reply also removes that reply's Details: the cards and tool results of its turn and its tool-call journal; other turns stay", () => {
  const raw = openRaw();
  const h = harness({ raw });
  for (const ddl of [
    "CREATE TABLE IF NOT EXISTS engine_turn_blocks (turn_id TEXT NOT NULL, idx INTEGER NOT NULL, kind TEXT NOT NULL, data TEXT NOT NULL, at INTEGER NOT NULL)",
    "CREATE TABLE IF NOT EXISTS engine_turn_info (turn_id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, reply_message_id TEXT, info TEXT, cost TEXT, updated_at INTEGER)",
    "CREATE TABLE IF NOT EXISTS engine_turn_journal (turn_id TEXT NOT NULL, call_id TEXT NOT NULL, thread_id TEXT NOT NULL, name TEXT, input_json TEXT, summary TEXT, at INTEGER)",
  ])
    raw.run(ddl);
  raw.run("INSERT INTO engine_turn_info (turn_id, thread_id, reply_message_id, info) VALUES ('t1', 'thr_1', 'msg_r1', ?), ('t2', 'thr_1', 'msg_r2', 'keep')", `details ${WORD}`);
  raw.run("INSERT INTO engine_turn_blocks (turn_id, idx, kind, data, at) VALUES ('t1', 0, 'tool', ?, 1), ('t2', 0, 'tool', 'keep', 1)", `result ${WORD}`);
  raw.run("INSERT INTO engine_turn_journal (turn_id, call_id, thread_id, name, input_json, summary, at) VALUES ('t1', 'c1', 'thr_1', 'records_get', ?, 'x', 1), ('t2', 'c2', 'thr_1', 'records_get', '{}', 'keep', 1)", `{"q":"${WORD}"}`);
  followDelete(h.db, { messageIds: ["msg_r1"] });
  assert.deepEqual(leftovers(raw), []);
  for (const t of ["engine_turn_blocks", "engine_turn_info", "engine_turn_journal"])
    assert.equal((raw.all(`SELECT COUNT(*) AS n FROM ${t}`) as Array<{ n: number }>)[0]!.n, 1, `${t}: the other turn's row stays`);
});
