// Whose word a piece of work is (word.ts), on the engine's own tables: it goes along with the work and is never made on the way.
import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "../fixtures/harness.ts";
import { ensure } from "../projections.ts";
import type { Db } from "../projections.ts";
import { handWord, keepWord, keptWord, madeInRow, setWord, touchWord, wordAfter, wordOfMessage, wordOfRow } from "../word.ts";
import type { Saver, Word } from "../word.ts";

const T = "thr_1",
  ADA = "agt_ada",
  DANA = "usr_dana",
  RAVI = "usr_ravi";

function world() {
  const { ctx } = harness();
  const db: Db = ctx.db;
  ensure(db);
  let seq = 0;
  const message = (id: string, by: string, how?: "typed" | "pressed" | "pressed after outside"): string => {
    db.run(
      "INSERT INTO engine_messages (id, thread_id, thread_seq, author_kind, author_id, mentions, depth, body, at) VALUES (?, ?, ?, ?, ?, '[]', 0, 'x', 1)",
      id,
      T,
      ++seq,
      by.startsWith("usr_") ? "person" : "agent",
      by,
    );
    if (how === "typed") db.run("INSERT INTO engine_typed_message (message_id, thread_id, at) VALUES (?, ?, 1)", id, T);
    else if (how) db.run("INSERT INTO engine_pressed_message (message_id, thread_id, at, own) VALUES (?, ?, 1, ?)", id, T, how === "pressed" ? 1 : 0);
    return id;
  };
  const row = (r: {
    message?: string;
    from?: string;
    word?: Word;
    into?: number;
    agent?: string;
    routine?: boolean;
  }): number => {
    db.run(
      "INSERT INTO engine_thread_queue (thread_id, qseq, agent_id, kind, message_id, from_principal, priority, state, enqueued_at, folded_into, routine, word_by, word_root, steer) VALUES (?, ?, ?, ?, ?, ?, 0, 'consumed', 1, ?, ?, ?, ?, 0)",
      T,
      ++seq,
      r.agent ?? ADA,
      r.message ? "message" : "wake",
      r.message ?? null,
      r.from ?? DANA,
      r.into ?? null,
      r.routine ? 1 : 0,
      r.word?.person ?? null,
      r.word?.root ?? null,
    );
    return seq;
  };
  const who = (q: number): string | undefined => wordOfRow(db, T, q)?.person;
  const agent = (q?: number, over: Partial<Saver> = {}): Saver => ({
    principal: { kind: "agent", id: ADA },
    origin: "engine",
    actingFor: DANA,
    thread: T,
    ...(q === undefined ? {} : { turn: { row: q } }),
    ...over,
  });
  return { db, message, row, who, agent };
}

test("what a person types or presses is their word; a line written in their name, or by an agent, is nobody's", () => {
  const w = world();
  assert.equal(w.who(w.row({ message: w.message("msg_t", DANA, "typed") })), DANA);
  assert.equal(w.who(w.row({ message: w.message("msg_p", DANA, "pressed") })), DANA);
  // after words from outside: theirs, and each serious step is looked at first. So is what was read together with it, and what comes of it
  const after = w.row({ message: w.message("msg_o", DANA, "pressed after outside") });
  assert.deepEqual(wordOfRow(w.db, T, after), { person: DANA, root: "msg_o", look: true });
  keepWord(w.db, { id: "msg_helper", threadId: T }, { threadId: T, agentId: ADA, row: after }, 1);
  assert.equal(keptWord(w.db, "msg_helper")?.look, true);
  const own = w.row({ message: w.message("msg_own", DANA, "typed") });
  assert.equal(wordOfRow(w.db, T, own)?.look, undefined);
  w.row({ message: "msg_o", into: own });
  assert.equal(wordOfRow(w.db, T, own)?.look, true);
  assert.equal(wordAfter(w.db, T, [after, w.row({ message: w.message("msg_own2", DANA, "typed") })])?.look, true);
  assert.equal(w.who(w.row({ message: w.message("msg_n", DANA) })), undefined);
  assert.equal(w.who(w.row({ message: w.message("msg_a", ADA) })), undefined);
  // another person's words, also where the turn runs for this one
  assert.equal(w.who(w.row({ message: w.message("msg_r", RAVI, "typed") })), undefined);
  assert.equal(w.who(w.row({})), undefined, "an agent that starts by itself");
  assert.equal(
    w.who(w.row({ message: "msg_t", routine: true })),
    undefined,
    "a routine has the word it was saved with, never the message's",
  );
});

test("work that goes on carries the word however many hops, and never gets one on the way", () => {
  const w = world();
  const first = w.row({ message: w.message("msg_1", DANA, "typed") });
  const inTurn = (row: number) => ({ threadId: T, agentId: ADA, row });
  let at = first;
  for (let hop = 0; hop < 5; hop++) {
    const id = w.message(`msg_hop${hop}`, ADA);
    keepWord(w.db, { id, threadId: T }, inTurn(at), 1);
    at = w.row({ message: id });
    assert.deepEqual(wordOfRow(w.db, T, at), { person: DANA, root: "msg_1" });
  }
  const theirs = w.row({ message: w.message("msg_mail", RAVI, "typed") });
  keepWord(w.db, { id: w.message("msg_x", ADA), threadId: T }, inTurn(theirs), 1);
  assert.equal(wordOfMessage(w.db, T, "msg_x"), undefined);
  // the row has to be the agent's own
  keepWord(w.db, { id: w.message("msg_y", "agt_bo"), threadId: T }, { threadId: T, agentId: "agt_bo", row: first }, 1);
  assert.equal(wordOfMessage(w.db, T, "msg_y"), undefined);
});

test("a turn that read several, and work that goes on with several, is one person's word only when each of them is", () => {
  const w = world();
  const own = w.row({ message: w.message("msg_1", DANA, "typed") });
  w.row({ message: w.message("msg_2", DANA, "pressed"), into: own });
  assert.equal(w.who(own), DANA);
  w.row({ message: w.message("msg_3", RAVI, "typed"), from: RAVI, into: own });
  assert.equal(w.who(own), undefined, "somebody else's message was read in it");
  const a = w.row({ message: "msg_1" }),
    b = w.row({ message: "msg_2" }),
    c = w.row({ message: "msg_3" });
  assert.equal(wordAfter(w.db, T, [a, b])?.person, DANA);
  assert.equal(wordAfter(w.db, T, [a, c]), undefined);
  assert.equal(wordAfter(w.db, T, []), undefined);
});

test("a call of a turn that was stopped does not count for the turn that runs now", () => {
  assert.equal(madeInRow({ qseq: 4 }, { row: 4 }), true);
  assert.equal(madeInRow({ qseq: 4 }, { row: 3 }), false);
});

test("a goal or a task is the word of the person who saved it, or of the work an agent made it in", () => {
  const w = world();
  const dana: Saver = { principal: { kind: "person", id: DANA }, origin: "user" };
  const own = w.row({ message: w.message("msg_1", DANA, "typed") });
  const theirs = w.row({ message: w.message("msg_2", RAVI, "typed") });
  const save = (by: Saver, made = false, like?: string): string | undefined => {
    setWord(w.db, by, { id: "tsk_1", made, ...(like ? { like } : {}) }, 1);
    return keptWord(w.db, "tsk_1")?.person;
  };
  assert.equal(save(dana, true), DANA);
  assert.equal(save(w.agent(own)), DANA, "an agent changes it because they asked");
  assert.equal(save(w.agent(theirs)), undefined, "an agent changes it for somebody else's words");
  assert.equal(save(w.agent(own)), undefined, "a part changed later does not make the rest theirs");
  assert.equal(save(dana), DANA, "they save it again");
  assert.equal(save(w.agent()), undefined, "an agent on its own");
  assert.equal(save(w.agent(own), true), DANA, "made in work they began");
  assert.equal(
    save({ principal: { kind: "person", id: DANA }, origin: "mcp" }),
    undefined,
    "a program with their key is not their hand",
  );
  assert.equal(save({ principal: { kind: "person", id: DANA }, origin: "hook" }), undefined);
  assert.equal(save(w.agent(theirs, { approvedBy: DANA })), DANA, "they said yes to it");
  assert.equal(
    save({ principal: { kind: "person", id: RAVI }, origin: "user" }),
    RAVI,
    "somebody else saved it: theirs, and it runs for Dana as nobody's",
  );
  assert.equal(w.who(w.row({ word: keptWord(w.db, "tsk_1")! })), undefined);
  // the server's own change leaves what stands, and a task it makes for a goal has the goal's
  setWord(w.db, dana, { id: "gol_1", made: true }, 1);
  const server: Saver = { principal: { kind: "service", id: "svc_host" } };
  assert.equal(save(server), RAVI);
  assert.equal(save(server, true, "gol_1"), DANA);
});

test("a message a job posts is the word it came with, only when that is its author's, and the first one stands", () => {
  const w = world();
  const { db } = w;
  const word = { person: DANA, root: "run_1/say" };
  const made = (id: string, by: string, given: Word | undefined): Word | undefined => {
    handWord(db, { id: w.message(id, by), threadId: T, author: by }, given, 1);
    return wordOfMessage(db, T, id);
  };
  assert.deepEqual(made("msg_j1", DANA, word), word);
  assert.deepEqual(made("msg_j2", DANA, { ...word, look: true }), { ...word, look: true });
  assert.equal(made("msg_j3", RAVI, word), undefined);
  assert.equal(made("msg_j4", DANA, undefined), undefined);
  handWord(db, { id: "msg_j2", threadId: T, author: DANA }, word, 2);
  assert.equal(wordOfMessage(db, T, "msg_j2")?.look, true);
  assert.equal(w.who(w.row({ message: "msg_j1" })), DANA);
  assert.equal(w.who(w.row({ message: "msg_j1", from: RAVI })), undefined, "a turn for somebody else");
});

test("a note, a step or a hand-in changed by anybody else takes the word off a task or a goal, and off its wakes that did not end", () => {
  const w = world();
  const dana: Saver = { principal: { kind: "person", id: DANA }, origin: "user" };
  const ravi: Saver = { principal: { kind: "person", id: RAVI }, origin: "user" };
  const own = w.row({ message: w.message("msg_1", DANA, "typed") });
  const looked = w.row({ message: w.message("msg_2", DANA, "pressed after outside") });
  const theirs = w.row({ message: w.message("msg_3", RAVI, "typed") });
  const after = (by: Saver, id = "tsk_1", about = "task:tsk_1:s1"): Array<Word | undefined> => {
    setWord(w.db, dana, { id, made: true, threadId: "thr_goal" }, 1);
    const waits = w.row({ word: { person: DANA, root: id } });
    const other = w.row({ word: { person: DANA, root: "tsk_12" } });
    w.db.run("UPDATE engine_thread_queue SET state = 'queued', about = ? WHERE qseq = ?", about, waits);
    w.db.run("UPDATE engine_thread_queue SET state = 'queued', about = 'task:tsk_12:s1' WHERE qseq = ?", other);
    touchWord(w.db, by, [id]);
    assert.deepEqual(wordOfRow(w.db, T, other), { person: DANA, root: "tsk_12" }, "another task's wake is left alone");
    return [keptWord(w.db, id), wordOfRow(w.db, T, waits)];
  };
  for (const [id, about] of [["tsk_1", "task:tsk_1:s1"], ["gol_1", "goal:wak_1:1"]] as const) {
    const word = { person: DANA, root: id };
    const kept = [word, word],
      look = [{ ...word, look: true }, { ...word, look: true }],
      gone = [undefined, undefined];
    assert.deepEqual(after(dana, id, about), kept, "by hand");
    assert.deepEqual(after(w.agent(own), id, about), kept, "in a turn they asked for");
    assert.deepEqual(after(w.agent(theirs, { approvedBy: DANA }), id, about), kept, "by their yes");
    assert.deepEqual(after({ principal: { kind: "service", id: "svc_host" } }, id, about), kept, "the server's own books");
    assert.deepEqual(after(w.agent(looked), id, about), look, "their turn after words from outside");
    assert.deepEqual(after(w.agent(), id, about), gone, "an agent on its own");
    assert.deepEqual(after(w.agent(theirs), id, about), gone, "somebody else's turn");
    assert.deepEqual(after(ravi, id, about), gone, "somebody else by hand");
    assert.deepEqual(after({ ...dana, origin: "mcp" }, id, about), gone, "a program with their key");
  }
  touchWord(w.db, dana, ["tsk_new"]);
  assert.equal(keptWord(w.db, "tsk_new"), undefined, "it never gives a word");
});

test("saving a part again does not clear what somebody else wrote in the rest: it is looked at from then on", () => {
  const w = world();
  const dana: Saver = { principal: { kind: "person", id: DANA }, origin: "user" };
  const own = w.row({ message: w.message("msg_1", DANA, "typed") });
  const save = (by: Saver, made = false): Word | undefined => (setWord(w.db, by, { id: "tsk_1", made }, 1), keptWord(w.db, "tsk_1"));
  assert.equal(save(dana, true)?.look, undefined);
  assert.equal(save(dana)?.look, undefined);
  touchWord(w.db, w.agent(), ["tsk_1"]);
  assert.deepEqual(save(dana), { person: DANA, root: "tsk_1", look: true });
  assert.equal(save(dana)?.look, true, "nor by saving twice");
  assert.equal(save(w.agent(own))?.look, true, "nor by a turn that read nothing");
});
