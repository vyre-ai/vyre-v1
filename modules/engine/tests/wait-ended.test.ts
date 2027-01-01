// The end of an agent's wait starts it once, for the person it worked for, or not at all.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { onWaitEnded, startHeldWaits, waitChat } from "../handlers/wait-ended.ts";
import type { WaitEnded } from "../handlers/wait-ended.ts";
import { bindHeldNotes, takeHeldNotes } from "../held-notes.ts";

const wake = { threadId: "thr_1", agentId: "agt_1", personId: "usr_olivia" };
const ended = (name = "run.succeeded", more: object = {}): WaitEnded => ({ name, payload: { runId: "run_1", summary: "The time came.", wake, ...more } });

function setup() {
  const raw = new DatabaseSync(":memory:");
  raw.exec("CREATE TABLE engine_wait_wakes (run_id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, at INTEGER NOT NULL)");
  raw.exec("CREATE TABLE engine_wait_held (run_id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, agent_id TEXT NOT NULL, person TEXT NOT NULL, note TEXT NOT NULL, at INTEGER NOT NULL)");
  raw.exec("CREATE TABLE engine_thread_queue (thread_id TEXT, qseq INTEGER, message_id TEXT, agent_id TEXT, from_principal TEXT, state TEXT, routine INTEGER DEFAULT 0, steer INTEGER DEFAULT 0)");
  raw.exec("CREATE TABLE engine_word (id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, word_by TEXT NOT NULL, word_root TEXT NOT NULL, word_look INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL)");
  const db = {
    all: (q: string, ...p: never[]) => raw.prepare(q).all(...p),
    run: (q: string, ...p: never[]) => void raw.prepare(q).run(...p),
    batch: (f: () => void) => {
      raw.exec("BEGIN");
      try {
        f();
        raw.exec("COMMIT");
      } catch (e) {
        raw.exec("ROLLBACK");
        throw e;
      }
    },
  };
  bindHeldNotes(db as never, () => 1);
  const started: string[] = [];
  const words: Array<string | undefined> = [];
  let broken = false;
  let paused = false;
  let agents: () => Promise<string[]> = async () => ["agt_1"];
  let opens: () => Promise<unknown> = async () => undefined;
  const engine = {
    wake: (_t: string, a: string, o: { from: string; word?: { person: string } }) => {
      if (broken) throw new Error("the disk is full");
      started.push(`${a} for ${o.from}`);
      words.push(o.word?.person);
      return 1;
    },
  };
  const told: string[] = [];
  let shut = false; // the server is sure this person may not read the chat
  const tellShutOut = async (threadId: string, personId: string): Promise<boolean> => shut && told.push(`${threadId} ${personId}`) > 0;
  const chat = { tellShutOut, agents: () => agents(), paused: async () => paused, usable: async () => true, open: () => opens() };
  const ctx = { db, now: () => 1 } as never;
  return {
    started,
    words,
    word: (run: string) => db.run("INSERT INTO engine_word VALUES (?, 'thr_1', 'usr_olivia', 'msg_1', 0, 1)", ...([run] as never[])),
    kept: () => db.all("SELECT id FROM engine_word").length,
    told,
    shut: () => (shut = true),
    pause: (p: boolean) => (paused = p),
    resume: () => startHeldWaits(ctx, engine as never, chat, "agt_1"),
    turn: (state: string, from = "usr_olivia", steer = 0) =>
      db.run("INSERT INTO engine_thread_queue (thread_id, qseq, message_id, agent_id, from_principal, state, steer) VALUES ('thr_1', 1, 'msg_1', 'agt_1', ?, ?, ?)", ...([from, state, steer] as never[])),
    breaks: (b: boolean) => (broken = b),
    chat: (f: () => Promise<string[]>) => (agents = f),
    opens: (f: () => Promise<unknown>) => (opens = f),
    send: (e: WaitEnded) => onWaitEnded(ctx, engine as never, chat, e),
    notes: () => takeHeldNotes("thr_1", "agt_1", "usr_olivia"),
  };
}
const refused = (code: string) => async (): Promise<string[]> => {
  throw Object.assign(new Error(code), { error: { code } });
};

test("the same end told twice starts the agent once", async () => {
  const s = setup();
  await Promise.all([s.send(ended()), s.send(ended())]);
  await s.send(ended());
  assert.deepEqual(s.started, ["agt_1 for usr_olivia"]);
  assert.deepEqual(s.notes(), ["Your wait is over: The time came."]);
});

test("a start that breaks halfway leaves nothing behind, and the next try starts it with one note", async () => {
  const s = setup();
  s.breaks(true);
  await assert.rejects(s.send(ended()), /disk is full/);
  s.breaks(false);
  await s.send(ended());
  assert.equal(s.started.length, 1);
  assert.equal(s.notes().length, 1);
});

test("a failed or cancelled wait starts it and says why", async () => {
  for (const [name, more] of [["run.failed", { summary: undefined, message: "The job broke." }], ["run.stopped", { summary: undefined, reason: "The job broke." }]] as const) {
    const s = setup();
    await s.send(ended(name, more));
    assert.equal(s.started.length, 1, name);
    assert.deepEqual(s.notes(), ["Your wait ended early: The job broke."]);
  }
});

test("a chat closed to the person, or without the agent, starts nobody; a server that cannot say is asked again", async () => {
  const s = setup();
  for (const code of ["permission.denied", "permission.suspended", "validation.not_found"]) {
    s.chat(refused(code));
    assert.deepEqual(await s.send(ended()), []);
  }
  s.chat(async () => ["agt_2"]);
  assert.deepEqual(await s.send(ended()), []);
  s.chat(async () => ["agt_1"]);
  s.opens(refused("permission.denied"));
  assert.deepEqual(await s.send(ended()), [], "the chat does not open for this person");
  s.chat(refused("internal.busy"));
  await assert.rejects(s.send(ended()));
  assert.deepEqual([s.started, s.notes()], [[], []]);
});

test("a paused agent starts when it is turned on again: once for all its waits, and only if the person may still open the chat", async () => {
  const s = setup();
  s.pause(true);
  await s.send(ended());
  await s.send(ended());
  await s.send(ended("run.succeeded", { runId: "run_2", summary: "The job is done." }));
  await s.resume();
  assert.deepEqual([s.started, s.notes()], [[], []], "still paused");
  s.pause(false);
  s.breaks(true);
  await assert.rejects(s.resume(), /disk is full/);
  s.breaks(false);
  await s.resume();
  await s.resume();
  assert.deepEqual(s.started, ["agt_1 for usr_olivia"]);
  assert.deepEqual(s.notes(), ["Your wait is over: The time came.", "Your wait is over: The job is done."]);

  const gone = setup();
  gone.pause(true);
  await gone.send(ended());
  gone.pause(false);
  gone.chat(refused("permission.denied"));
  await gone.resume();
  gone.chat(async () => ["agt_1"]);
  await gone.resume();
  assert.deepEqual([gone.started, gone.notes()], [[], []], "the person was taken out while it was paused");
});

test("a paused agent that is turned on again says once when the person of its waits is out of the chat", async () => {
  const s = setup();
  s.pause(true);
  await s.send(ended());
  await s.send({ ...ended(), payload: { ...ended().payload, runId: "run_2" } });
  assert.deepEqual(s.told, [], "nothing is said while it is paused");
  s.pause(false);
  s.opens(refused("validation.not_found"));
  s.shut();
  await s.resume();
  await s.resume();
  assert.deepEqual([s.started, s.told, s.notes()], [[], ["thr_1 usr_olivia"], []]);
});

test("a message that started the agent and ended its wait starts it once", async () => {
  const by = ended("run.succeeded", { wake: { ...wake, messageId: "msg_1" } });
  const note = ["Your wait is over: The time came."];
  const cases: Array<[string, Parameters<ReturnType<typeof setup>["turn"]>, number, string[]]> = [
    ["not begun yet: it is given the note", ["queued"], 0, note],
    ["running", ["running"], 0, []],
    ["over", ["done"], 0, []],
    ["read by a turn that runs", ["queued", "usr_olivia", 1], 0, []],
    ["taken back or stopped", ["cancelled"], 1, note],
    ["written by somebody else", ["done", "usr_sam"], 1, note],
  ];
  for (const [what, turn, starts, notes] of cases) {
    const s = setup();
    s.turn(...turn);
    await s.send(by);
    assert.deepEqual([s.started.length, s.notes()], [starts, notes], what);
  }
  const other = setup();
  other.turn("done");
  await other.send(ended());
  assert.equal(other.started.length, 1, "a turn that is over says nothing about a wait that ended by something else");
});

test("nobody starts in an archived channel, or in a thread under one of its messages", async () => {
  const chats: Record<string, object> = {
    thr_main: { channelId: "chn_1", agents: [{ agentId: "agt_1" }] },
    thr_reply: { parentThreadId: "thr_main", agents: [{ agentId: "agt_1" }] },
  };
  let archived = true;
  const host = {
    call: async (cap: string, i: Record<string, unknown>): Promise<unknown> =>
      cap === "threads.get" ? { thread: chats[String(i["threadId"])] } : { channel: { archived } },
  };
  const chat = waitChat(host, async () => undefined);
  for (const t of Object.keys(chats)) assert.deepEqual(await chat.agents(t, "usr_olivia"), [], t);
  archived = false;
  for (const t of Object.keys(chats)) assert.deepEqual(await chat.agents(t, "usr_olivia"), ["agt_1"], t);
});

test("the work goes on as the word of whoever began it, also when the agent was paused meanwhile and only when every wait has it", async () => {
  const w = setup();
  w.word("run_1");
  await w.send(ended());
  assert.deepEqual(w.words, ["usr_olivia"]);
  await w.send(ended("run.succeeded", { runId: "run_2" }));
  assert.deepEqual(w.words, ["usr_olivia", undefined]);
  for (const [runs, word] of [[["run_3", "run_4"], "usr_olivia"], [["run_5", "run_6"], undefined]] as const) {
    w.pause(true);
    w.word(runs[0]);
    if (word) w.word(runs[1]);
    for (const runId of runs) await w.send(ended("run.succeeded", { runId }));
    w.pause(false);
    await w.resume();
    assert.equal(w.words.at(-1), word);
  }
  assert.equal(w.words.length, 4);
  assert.equal(w.kept(), 0, "a wait that is over keeps nothing");
});
