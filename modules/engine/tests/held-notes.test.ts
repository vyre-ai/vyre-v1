// A note left for an agent's next turn (the answer to a held call, a file reviewed) is kept in the database, so a restart between the answer and the turn does not lose it; it is given once, to the
// right person's turn, and erased with the conversation.
import test from "node:test";
import assert from "node:assert/strict";
import { bindHeldNotes, chatOfHold, queueHeldNote, takeHeldNotes, withHeldNotes } from "../held-notes.ts";
import { eraseConversation } from "../cli-sessions.ts";
import { harness } from "../fixtures/harness.ts";
import { scriptedProvider } from "../../../agent/src/turn-engine/scripted-session.ts";
import type { SessionSpec, TurnInput } from "../../../agent/src/turn-engine/types.ts";

test("a note survives a restart, is given once, and only to the person it was for", () => {
  const h = harness();
  bindHeldNotes(h.db);
  try {
    queueHeldNote("thr_1", "agt_a", "Ana reviewed brief.docx.", "usr_ana");
    queueHeldNote("thr_1", "agt_a", "A watcher fired.");
    bindHeldNotes(h.db); // a restart: a new process binds the same database
    assert.deepEqual(takeHeldNotes("thr_1", "agt_a", "usr_ben"), ["A watcher fired."], "Ben gets the one for nobody, not Ana's");
    assert.deepEqual(takeHeldNotes("thr_1", "agt_a", "usr_ana"), ["Ana reviewed brief.docx."]);
    assert.deepEqual(takeHeldNotes("thr_1", "agt_a", "usr_ana"), [], "each is given once");
  } finally {
    bindHeldNotes(null);
  }
});

test("the notes of one agent in one chat are ten at most, the newest; and an erase of the conversation takes them", () => {
  const h = harness();
  bindHeldNotes(h.db);
  try {
    for (let i = 0; i < 14; i++) queueHeldNote("thr_1", "agt_a", `note ${i}`, "usr_ana");
    queueHeldNote("thr_2", "agt_a", "another chat", "usr_ana");
    eraseConversation(h.db, { threadId: "thr_1", agentId: "agt_a" });
    assert.deepEqual(takeHeldNotes("thr_1", "agt_a", "usr_ana"), [], "erased with the conversation");
    assert.deepEqual(takeHeldNotes("thr_2", "agt_a", "usr_ana"), ["another chat"]);
    for (let i = 0; i < 14; i++) queueHeldNote("thr_1", "agt_a", `note ${i}`, "usr_ana");
    assert.deepEqual(takeHeldNotes("thr_1", "agt_a", "usr_ana").length, 10);
  } finally {
    bindHeldNotes(null);
  }
});

test("a note given to a try the AI account refused is there for the next try, and is then given once", async () => {
  const h = harness();
  bindHeldNotes(h.db);
  try {
    queueHeldNote("thr_1", "agt_a", "Your held call was approved.", "usr_ana");
    let tries = 0;
    const p = scriptedProvider({
      script: () => (++tries === 1 ? [{ type: "error", code: "provider.rate_limited", message: "the plan is full" }] : [{ type: "done" }]),
    });
    const s = await withHeldNotes(p.openSession)({ threadId: "thr_1" } as SessionSpec);
    const input = { threadId: "thr_1", agent: { id: "agt_a", mode: "lead" }, asker: "usr_ana" } as unknown as TurnInput;
    for (let i = 0; i < 3; i++) for await (const _ of s.send(input)) void _;
    assert.deepEqual(
      p.sessions[0]!.inputs.map((i) => (i as { notice?: string }).notice),
      ["Your held call was approved.", "Your held call was approved.", undefined],
    );
  } finally {
    bindHeldNotes(null);
  }
});

test("an answer whose agent was erased meanwhile wakes nobody; any other failure is raised, so it is tried again", async () => {
  const failing = (code: string) => async (): Promise<unknown> => {
    throw Object.assign(new Error("no"), { error: { code } });
  };
  assert.equal(await chatOfHold(async () => ({ threadId: "thr_1" }), "hld_1"), "thr_1");
  assert.equal(await chatOfHold(failing("permission.not_found"), "hld_1"), undefined);
  await assert.rejects(chatOfHold(failing("internal.unexpected"), "hld_1"));
});
