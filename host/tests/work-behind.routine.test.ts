// Is an agent's work in a chat a routine's? The watchers on news ask, so that two routines never wake each other.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { workBehind } from "../src/daemon/work-behind.ts";

test("a chat is a routine's while its last turn was started by one, also in a chat its work was given out to", () => {
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE engine_thread_queue (thread_id TEXT, qseq INTEGER, state TEXT, routine INTEGER)");
  const put = (thread: string, qseq: number, state: string, routine: number) => db.prepare("INSERT INTO engine_thread_queue VALUES (?, ?, ?, ?)").run(thread, qseq, state, routine);
  const { routineChat } = workBehind((sql, ...v) => db.prepare(sql).all(...v), (id) => (id === "thr_helper" ? [id, "thr_routine"] : [id]));
  put("thr_asked", 1, "done", 0);
  put("thr_routine", 1, "running", 1);
  assert.equal(routineChat("thr_asked"), false);
  assert.equal(routineChat("thr_routine"), true);
  assert.equal(routineChat("thr_helper"), true, "work given out from a routine's chat");
  put("thr_routine", 2, "queued", 0);
  assert.equal(routineChat("thr_routine"), true, "what still waits changes nothing");
  put("thr_routine", 3, "running", 0);
  assert.equal(routineChat("thr_routine"), false, "a person asked there since");
});
