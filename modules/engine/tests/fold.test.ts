// A reply chain folded into its parent (handlers/fold.ts): the engine makes its copy of each moved message again in the parent, drops what it kept for the old thread, and makes the open chats read again.
import test from "node:test";
import assert from "node:assert/strict";
import { followFold } from "../handlers/fold.ts";
import { appendRows, loadRows, onThreadReload, resumeId, saveResumeId, saveCompaction } from "../cli-sessions.ts";
import { sqlMessages } from "../projections.ts";
import { harness, NOW, openRaw } from "../fixtures/harness.ts";

function world() {
  const raw = openRaw();
  const h = harness({ raw });
  raw.run("CREATE TABLE IF NOT EXISTS engine_messages (id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, thread_seq INTEGER NOT NULL, author_kind TEXT NOT NULL, author_id TEXT NOT NULL, mentions TEXT NOT NULL, depth INTEGER NOT NULL, body TEXT NOT NULL, at INTEGER NOT NULL)");
  raw.run("CREATE TABLE IF NOT EXISTS engine_agent_state (thread_id TEXT NOT NULL, agent_id TEXT NOT NULL, mode TEXT, updated_at INTEGER, PRIMARY KEY (thread_id, agent_id))");
  const put = (id: string, t: string, seq: number) => raw.run("INSERT INTO engine_messages (id, thread_id, thread_seq, author_kind, author_id, mentions, depth, body, at) VALUES (?, ?, ?, 'person', 'usr_ana', '[]', 0, ?, ?)", id, t, seq, `old ${id}`, NOW);
  put("msg_1", "thr_reply", 1);
  put("msg_2", "thr_reply", 2);
  put("msg_p", "thr_parent", 7);
  sqlMessages(h.db); // the columns that came later
  raw.run("UPDATE engine_messages SET talk_seq = 1 WHERE id = 'msg_2'");
  raw.run("INSERT INTO engine_agent_state (thread_id, agent_id, mode, updated_at) VALUES ('thr_reply', 'agt_a', 'lead', 1), ('thr_parent', 'agt_a', 'lead', 1)");
  saveResumeId(h.db, { threadId: "thr_reply", agentId: "agt_a", driver: "claude_code" }, "sess_reply", 1);
  saveResumeId(h.db, { threadId: "thr_parent", agentId: "agt_a", driver: "claude_code" }, "sess_parent", 1);
  saveCompaction(h.db, { threadId: "thr_reply", agentId: "agt_a", how: "vyre", upToSeq: 2, summary: "the reply chain", keep: "", used: 1, window: 2, at: 1 });
  appendRows(h.db, { threadId: "thr_reply", agentId: "agt_a", person: "*" }, [{ kind: "msg", msg: { role: "user", text: "old msg_1" }, messageId: "msg_1", chatSeq: 1 }], NOW);
  const calls: Array<{ cap: string; input: Record<string, unknown>; as?: string }> = [];
  const call = async (cap: string, input: unknown, as?: string): Promise<unknown> => {
    const i = input as Record<string, string>;
    calls.push({ cap, input: i, ...(as ? { as } : {}) });
    if (cap === "threads.get") return { thread: { foldedInto: "thr_parent" } };
    if (cap === "chat.message.get") return { message: { threadId: "thr_parent", threadSeq: i["messageId"] === "msg_1" ? 8 : 9, body: `moved ${i["messageId"]}` } };
    return {};
  };
  return { raw, h, call, calls };
}

test("a fold moves the engine's copy of each message into the parent at its new place, and drops every session, summary and log of the old thread", async () => {
  const w = world();
  const reloaded: string[] = [];
  onThreadReload((t) => void reloaded.push(t));
  try {
    const out = await followFold(w.h.ctx, w.call, { payload: { threadId: "thr_reply", fields: ["foldedInto"] } });
    assert.equal(out.length, 1);
    assert.deepEqual(w.raw.all("SELECT id, thread_id, thread_seq, talk_seq, body FROM engine_messages ORDER BY id"), [
      { id: "msg_1", thread_id: "thr_parent", thread_seq: 8, talk_seq: null, body: "moved msg_1" },
      { id: "msg_2", thread_id: "thr_parent", thread_seq: 9, talk_seq: null, body: "moved msg_2" },
      { id: "msg_p", thread_id: "thr_parent", thread_seq: 7, talk_seq: null, body: "old msg_p" },
    ]);
    assert.equal(resumeId(w.h.db, { threadId: "thr_reply", agentId: "agt_a", driver: "claude_code" }), null, "the old thread's session is gone");
    assert.equal(resumeId(w.h.db, { threadId: "thr_parent", agentId: "agt_a", driver: "claude_code" }), "sess_parent", "the parent's stays");
    assert.equal(loadRows(w.h.db, { threadId: "thr_reply", agentId: "agt_a", person: "*" }), null);
    assert.equal((w.raw.all("SELECT COUNT(*) AS n FROM engine_compactions WHERE thread_id = 'thr_reply'") as Array<{ n: number }>)[0]!.n, 0);
    assert.deepEqual(w.raw.all("SELECT thread_id FROM engine_agent_state"), [{ thread_id: "thr_parent" }]);
    assert.deepEqual(reloaded.sort(), ["thr_parent", "thr_reply"], "the open chats read again");
  } finally {
    onThreadReload(null);
  }
});

test("an update that is not a fold, and a fold of a chat the engine never copied, do no harm", async () => {
  const w = world();
  assert.deepEqual(await followFold(w.h.ctx, w.call, { payload: { threadId: "thr_reply", fields: ["title"] } }), []);
  assert.equal(w.calls.length, 0, "not even asked");
  assert.equal(resumeId(w.h.db, { threadId: "thr_reply", agentId: "agt_a", driver: "claude_code" }), "sess_reply");
  const fresh = await followFold(w.h.ctx, w.call, { payload: { threadId: "thr_none", fields: ["foldedInto"] } });
  assert.equal(fresh.length, 1, "nothing to move, nothing to drop");
});

test("a message the chat cannot show stays where it was, and the sessions still go", async () => {
  const w = world();
  const failing = async (cap: string, input: unknown, as?: string): Promise<unknown> => {
    if (cap === "chat.message.get") throw new Error("gone");
    return w.call(cap, input, as);
  };
  await followFold(w.h.ctx, failing, { payload: { threadId: "thr_reply", fields: ["foldedInto"] } });
  assert.equal((w.raw.all("SELECT COUNT(*) AS n FROM engine_messages WHERE thread_id = 'thr_reply'") as Array<{ n: number }>)[0]!.n, 2);
  assert.equal(resumeId(w.h.db, { threadId: "thr_reply", agentId: "agt_a", driver: "claude_code" }), null);
});
