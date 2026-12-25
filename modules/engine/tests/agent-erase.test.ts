// Deleting an agent for good also takes the engine's own record of what the agent read and said: its log, its summaries and the program's session ids, in its one-to-one chats and in chats it shared.
import test from "node:test";
import assert from "node:assert/strict";
import { hostCalls } from "../impl.ts";
import { appendRows, generationOf, loadRows, onConversationErased, saveCompaction, saveResumeId } from "../cli-sessions.ts";
import { harness, NOW } from "../fixtures/harness.ts";
import { ensureExtra } from "../handlers/extra/schema.ts";
import type { LogRow } from "../../../agent/src/engine/store.ts";

const row = (text: string, id: string): LogRow => ({
  kind: "msg",
  msg: { role: "user", text },
  messageId: id,
  chatSeq: 1,
  join: true,
});
const gone = { threadId: "thr_own", agentId: "agt_gone", person: "usr_olivia" };
const shared = { ...gone, threadId: "thr_room" };
const other = { threadId: "thr_room", agentId: "agt_stays", person: "usr_olivia" };
const erase = (h: ReturnType<typeof harness>, dry: boolean): void =>
  void (hostCalls["engine.erase_agent"] as unknown as (ctx: unknown, i: unknown) => unknown)(h.ctx, {
    agentId: "agt_gone",
    name: "Gone",
    ids: ["thr_own"],
    dry,
  });
function world(): ReturnType<typeof harness> {
  const h = harness();
  appendRows(h.db, gone, [row("a private word", "msg_1")], NOW);
  appendRows(h.db, shared, [row("a word in the room", "msg_2")], NOW);
  appendRows(h.db, other, [row("a word in the room", "msg_2")], NOW);
  return h;
}

test("nothing the deleted agent read is left, in its own chats or in shared ones, and another agent's log stays", () => {
  const h = world();
  erase(h, false);
  assert.equal(loadRows(h.db, gone), null, "its one-to-one chat");
  assert.equal(loadRows(h.db, shared), null, "what it read in a chat with others");
  assert.notEqual(loadRows(h.db, other), null, "the other agent in that chat keeps its own");
  assert.ok(!JSON.stringify(h.db.all("SELECT * FROM engine_session_rows")).includes("a private word"));
});

test("only counting changes nothing", () => {
  const h = world();
  erase(h, true);
  assert.notEqual(loadRows(h.db, gone), null);
  assert.notEqual(loadRows(h.db, shared), null);
});

test("the session of an outside program is forgotten too, so a new agent can not go on in it", () => {
  const h = world();
  for (const k of [gone, shared]) {
    saveResumeId(h.db, { ...k, driver: "codex" }, "sess_old", NOW);
    saveCompaction(h.db, { threadId: k.threadId, agentId: k.agentId, how: "vyre", upToSeq: 1, summary: "earlier words", keep: "", used: 1, window: 2, at: NOW });
  }
  erase(h, false);
  for (const t of ["engine_cli_sessions", "engine_compactions"])
    assert.deepEqual(h.db.all(`SELECT * FROM ${t} WHERE agent_id = 'agt_gone'`), [], t);
});

test("the tool calls and results of its turns go, in a shared chat too, and those of another agent stay", () => {
  const h = world();
  h.db.run(
    "CREATE TABLE IF NOT EXISTS engine_turn_info (turn_id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, reply_message_id TEXT, info TEXT, cost TEXT, updated_at INTEGER NOT NULL)",
  );
  ensureExtra(h.db);
  for (const agent of ["agt_gone", "agt_stays"]) {
    const turn = `turn_${agent}`;
    h.db.run(
      "INSERT INTO engine_turns (turn_id, thread_id, agent_id, asker, engine, model, placement, state, trace_id, qseq, started_at, tokens_in, tokens_out, cost_micros) VALUES (?, 'thr_room', ?, 'usr_olivia', 'x', 'x', 'x', 'done', 'x', ?, 1, 0, 0, 0)",
      turn, agent, agent.length,
    );
    h.db.run("INSERT INTO engine_turn_blocks (turn_id, idx, kind, data, at) VALUES (?, 0, 'tool', 'a private result', 1)", turn);
    h.db.run("INSERT INTO engine_turn_journal (turn_id, call_id, thread_id, name, safety, state, input_json, summary, at) VALUES (?, 'c1', 'thr_room', 'x', 'read', 'done', 'a private question', 'x', 1)", turn);
    h.db.run("INSERT INTO engine_turn_info (turn_id, thread_id, info, updated_at) VALUES (?, 'thr_room', 'private details', 1)", turn);
  }
  erase(h, false);
  for (const t of ["engine_turn_blocks", "engine_turn_journal", "engine_turn_info"])
    assert.deepEqual((h.db.all(`SELECT turn_id FROM ${t}`) as { turn_id: string }[]).map((r) => r.turn_id), ["turn_agt_stays"], t);
});

test("a turn that still runs while the agent is deleted can not write its words back", () => {
  const h = world();
  const before = [generationOf(h.db, gone), generationOf(h.db, shared)];
  erase(h, false);
  const after = [generationOf(h.db, gone), generationOf(h.db, shared)];
  assert.notEqual(after[0], before[0]);
  assert.notEqual(after[1], before[1]);
});

test("the engine's own copy of every message goes with a one-to-one chat, and stays in a chat with others", () => {
  const h = world();
  h.db.run(
    "CREATE TABLE IF NOT EXISTS engine_messages (id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, thread_seq INTEGER NOT NULL, author_kind TEXT NOT NULL, author_id TEXT NOT NULL, mentions TEXT NOT NULL, depth INTEGER NOT NULL, body TEXT NOT NULL, at INTEGER NOT NULL)",
  );
  for (const t of ["thr_own", "thr_room"])
    h.db.run(
      "INSERT INTO engine_messages (id, thread_id, thread_seq, author_kind, author_id, mentions, depth, body, at) VALUES (?, ?, 1, 'person', 'usr_olivia', '[]', 0, 'a word', 1)",
      `msg_${t}`, t,
    );
  const before = { ...gone, agentId: "agt_before" }; // an agent that was taken out of this chat earlier: its log quotes the same chat
  appendRows(h.db, before, [row("a private word", "msg_1")], NOW);
  erase(h, false);
  assert.equal(loadRows(h.db, before), null, "what an earlier agent read in that chat");
  assert.deepEqual((h.db.all("SELECT thread_id FROM engine_messages") as { thread_id: string }[]).map((r) => r.thread_id), ["thr_room"]);
});

test("the agent's running program is closed in every chat it was in, or it would still remember", () => {
  const h = world();
  const closed = new Set<string>();
  onConversationErased((t) => void closed.add(t));
  try {
    erase(h, false);
  } finally {
    onConversationErased(null);
  }
  assert.deepEqual([...closed].sort(), ["thr_own", "thr_room"]);
});
