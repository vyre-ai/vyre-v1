// The same work asked for three times by one person is noticed, once; two times, another person, or old work is not.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { noteWork } from "../repeats.ts";
import type { Db } from "../projections.ts";

const DAY = 24 * 60 * 60 * 1000;
function world() {
  const sql = new DatabaseSync(":memory:");
  for (const f of ["0023_repeats.sql", "0025_repeat_offer.sql"]) sql.exec(readFileSync(new URL(`../migrations/${f}`, import.meta.url), "utf8"));
  const db = {
    all: (q: string, ...a: never[]) => sql.prepare(q).all(...a),
    run: (q: string, ...a: never[]) => ({ changes: Number(sql.prepare(q).run(...a).changes) }),
  } as unknown as Db;
  let n = 0;
  const turn = (who = "usr_dana", did: string[] | undefined = ["invoice_create", "mail_send"], at = 0, runId?: string): void => {
    noteWork(db, at, { payload: { turnId: `t${++n}`, threadId: "thr_1", ...(did ? { did, askedBy: who } : {}) }, ...(runId ? { runId } : {}) });
  };
  const noticed = () => sql.prepare("SELECT person, work, state FROM automations_noticed").all().map((r) => ({ ...r }));
  return { db, turn, noticed };
}

test("three times makes one offer to that person, two times none", () => {
  const w = world();
  w.turn();
  w.turn();
  assert.deepEqual(w.noticed(), []);
  w.turn();
  w.turn();
  assert.deepEqual(w.noticed(), [{ person: "usr_dana", work: '["invoice_create","mail_send"]', state: "open" }]);
});

test("different work, another person, a turn delivered twice and an Automation's own turns do not add up", () => {
  const w = world();
  w.turn();
  w.turn("usr_dana", ["mail_send", "invoice_create"]);
  w.turn("usr_lee");
  w.turn("usr_dana", []);
  w.turn("usr_dana", ["invoice_create", "mail_send"], 0, "run_1");
  noteWork(w.db, 0, { payload: { turnId: "t1", threadId: "thr_1", askedBy: "usr_dana", did: ["invoice_create", "mail_send"] } });
  w.turn();
  assert.deepEqual(w.noticed(), []);
});

test("work older than 30 days is forgotten", () => {
  const w = world();
  w.turn("usr_dana", ["file_send"], 0);
  w.turn("usr_dana", ["file_send"], 0);
  w.turn("usr_dana", ["file_send"], 31 * DAY);
  assert.deepEqual(w.noticed(), []);
});

test("one step on its own, such as a file move, is never offered however often it is done", () => {
  const { db } = world();
  for (const n of [1, 2, 3, 4]) assert.equal(noteWork(db, 0, { payload: { turnId: `s${n}`, threadId: "thr_1", agentId: "agt_1", askedBy: "usr_dana", did: ["files_move"] } }), undefined);
});
