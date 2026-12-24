import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { CARRY_ON, dropStopCards, raiseBrakeAsk, unaskedStops } from "../handlers/brake-ask.ts";
import { rememberAsk, resumeOnAnswer } from "../handlers/checkpoint.ts";
import type { Ask } from "../handlers/checkpoint.ts";

const stop = { threadId: "thr_1", agentId: "agt_1", qseq: 7, about: "goal:abc", from: "usr_dana", times: 6 };

test("the person reads which agent, for what and how often, and only their Carry on wakes it", async () => {
  const made: Record<string, unknown>[] = [];
  const asks: Ask[] = [];
  const carried: number[] = [];
  let finishedBy = "usr_eli";
  const call = async (cap: string, input: unknown): Promise<unknown> => {
    if (cap === "tasks.history") return { entries: [{ type: "completed", by: finishedBy }] };
    made.push(input as Record<string, unknown>);
    return { task: { id: "tsk_1" } };
  };
  await raiseBrakeAsk(call, stop, "Intake", (a) => asks.push(a));
  assert.equal(made[0]!["title"], "Vyre stopped Intake: 6 times for the same goal");
  assert.deepEqual(made[0]!["assigned"], { kind: "person", id: "usr_dana" });
  assert.deepEqual(made[0]!["actions"], [{ key: "answer", label: "Carry on" }]);
  assert.equal(made[0]!["summary"], "Intake was woken 6 times for the same goal and nobody wrote in between. It is not woken for this again until you write in the chat, press Carry on, or an hour goes by without it being asked.");
  const done = { payload: { taskId: "tsk_1", to: "done" } };
  const press = () => resumeOnAnswer(call, done, (id) => asks.find((a) => a.taskId === id), async (a) => (carried.push(a.qseq), true));
  assert.equal(await press(), false, "someone else finished it");
  finishedBy = "usr_dana";
  assert.equal(await press(), true);
  assert.deepEqual(carried, [7]);
});

test("a wake nobody stands behind asks nobody", async () => {
  let asked = 0;
  await raiseBrakeAsk(async () => ((asked += 1), {}), { ...stop, from: "agt_2" }, "Intake", () => {});
  assert.equal(asked, 0);
});

/** The two tables the cards are read from, in memory. */
function tables() {
  const raw = new DatabaseSync(":memory:");
  raw.exec("CREATE TABLE engine_thread_queue (thread_id TEXT, qseq INTEGER, kind TEXT, agent_id TEXT, from_principal TEXT, about TEXT, stop_reason TEXT)");
  const db = { all: (q: string, ...p: never[]) => raw.prepare(q).all(...p), run: (q: string, ...p: never[]) => void raw.prepare(q).run(...p) } as never;
  const row = (qseq: number, kind: string, about: string | null, why: string | null = null): void =>
    void raw.prepare("INSERT INTO engine_thread_queue VALUES (?, ?, ?, ?, ?, ?, ?)").run("thr_1", qseq, kind, "agt_1", "usr_dana", about, why);
  return { db, row };
}
const card = (db: never, taskId: string, qseq: number): void => rememberAsk(db, { taskId, threadId: "thr_1", agentId: "agt_1", nodeId: CARRY_ON, qseq, asker: "usr_dana" }, 1);

test("a stop whose card was never made gets one after a restart, and only while the agent is still stopped", () => {
  const { db, row } = tables();
  for (let q = 1; q <= 6; q++) row(q, "wake", "goal:abc");
  row(7, "wake", "goal:abc", "brake");
  row(8, "wake", "goal:abc", "brake");
  assert.deepEqual(unaskedStops(db), [{ threadId: "thr_1", agentId: "agt_1", qseq: 7, about: "goal:abc", from: "usr_dana", times: 6 }]);
  card(db, "tsk_1", 7);
  assert.deepEqual(unaskedStops(db), [], "the card is there");

  for (const later of [["message", null, null], ["wake", "goal:abc", null], ["wake", "goal:abc", "carried"]] as const) {
    const t = tables();
    t.row(1, "wake", "goal:abc", "brake");
    t.row(2, later[0], later[1], later[2]);
    assert.deepEqual(unaskedStops(t.db), [], `no card once the stop is over (${later.join(" ")})`);
  }
});

test("the card goes away when the agent is at work on that again, or a person has written, not for other work", async () => {
  const { db, row } = tables();
  row(1, "wake", "goal:abc", "brake");
  card(db, "tsk_1", 1);
  row(2, "wake", "task:other");
  row(3, "wake", "goal:abc");
  const withdrawn: unknown[] = [];
  const call = async (cap: string, input: unknown): Promise<unknown> => void withdrawn.push([cap, (input as { taskId: string }).taskId]);
  await dropStopCards(call, db, "thr_1", "agt_1", 2);
  assert.deepEqual(withdrawn, [], "other work says nothing about this stop");
  await dropStopCards(call, db, "thr_1", "agt_1", 3);
  await dropStopCards(call, db, "thr_1", "agt_1", 3);
  assert.deepEqual(withdrawn, [["tasks.withdraw", "tsk_1"]]);

  card(db, "tsk_2", 1);
  row(4, "message", null);
  await dropStopCards(call, db, "thr_1", "agt_1", 4);
  assert.deepEqual(withdrawn.at(-1), ["tasks.withdraw", "tsk_2"]);
});

test("a card that could not be taken back is reported, and tried again at the next turn", async () => {
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE engine_thread_queue (thread_id, qseq, kind, agent_id, about, stop_reason, from_principal); CREATE TABLE engine_checkpoint_asks (task_id, thread_id, agent_id, node_id, qseq, asker)");
  db.exec("INSERT INTO engine_thread_queue VALUES (\x27thr_1\x27,1,\x27wake\x27,\x27agt_1\x27,\x27goal:abc\x27,\x27brake\x27,\x27usr_dana\x27),(\x27thr_1\x27,2,\x27message\x27,\x27agt_1\x27,NULL,NULL,\x27usr_dana\x27)");
  db.exec(`INSERT INTO engine_checkpoint_asks VALUES (\x27tsk_1\x27,\x27thr_1\x27,\x27agt_1\x27,\x27${CARRY_ON}\x27,1,\x27usr_dana\x27)`);
  const wrapped = { all: (sql: string, ...a: (string | number)[]) => db.prepare(sql).all(...a), run: (sql: string, ...a: (string | number)[]) => db.prepare(sql).run(...a) } as unknown as Parameters<typeof dropStopCards>[1];
  let fail = true;
  const tried: string[] = [];
  const call = async (_cap: string, input: unknown): Promise<unknown> => {
    tried.push((input as { taskId: string }).taskId);
    if (fail) throw new Error("no answer");
    return { withdrawn: 1 };
  };
  await assert.rejects(dropStopCards(call, wrapped, "thr_1", "agt_1", 2), /no answer/);
  fail = false;
  await dropStopCards(call, wrapped, "thr_1", "agt_1", 2);
  assert.deepEqual(tried, ["tsk_1", "tsk_1"]);
});
