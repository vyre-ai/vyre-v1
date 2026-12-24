// Work waits for a full plan, or for a yes to a paid key. When the person signs in again their own sign-in can answer it, so it starts then and not at the hour.
import test from "node:test";
import assert from "node:assert/strict";
import { dueAgain } from "../key-back.ts";
import { harness } from "../fixtures/harness.ts";
import { sqlQueue } from "../projections.ts";

const NOW = 1_000_000;
const LATER = NOW + 3_600_000;

test("a sign-in makes that person's waiting messages due at once, and nobody else's", () => {
  const { db } = harness();
  const queue = sqlQueue(db, () => NOW);
  const put = (thread: string, person: string): void => {
    const row = queue.enqueue({ threadId: thread, kind: "message", agentId: "agt_1", from: person, body: "hello", mode: "queue", messageId: `msg_${thread}`, enqueuedAt: NOW, priority: 0, routine: false, steer: false } as never);
    queue.hold(thread, row.qseq, LATER);
  };
  put("thr_dana", "usr_dana");
  put("thr_sam", "usr_sam");
  const due = (): string[] =>
    (db.all("SELECT thread_id FROM engine_thread_queue WHERE held_until <= ?", NOW) as Array<{ thread_id: string }>).map((r) => r.thread_id);
  const signedIn = new Set<string>(["usr_sam"]);
  const closed = new Set<string>();
  const look = (): string[] => dueAgain(db, (p) => signedIn.has(p), closed, NOW);
  assert.deepEqual(look(), [], "Sam was signed in all along: their wait is a full plan, and it keeps its time");
  assert.deepEqual(due(), []);
  signedIn.add("usr_dana");
  assert.deepEqual(look(), ["usr_dana"]);
  assert.deepEqual(due(), ["thr_dana"]);
  assert.deepEqual(look(), [], "once");
});

test("someone whose work waits outside the chat queue is watched too, and is named when their key is back", () => {
  const { db } = harness();
  sqlQueue(db, () => NOW);
  const signedIn = new Set<string>();
  const closed = new Set<string>(["usr_dana"]);
  const look = (): string[] => dueAgain(db, (p) => signedIn.has(p), closed, NOW);
  assert.deepEqual(look(), [], "still signed out");
  signedIn.add("usr_dana");
  assert.deepEqual(look(), ["usr_dana"]);
  assert.deepEqual(look(), [], "once");
});
