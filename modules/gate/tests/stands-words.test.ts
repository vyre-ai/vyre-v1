// Opening a place opens the tasks in it: the question names those with private words, and one that comes later makes a yes stale.
import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "../fixtures/db.ts";
import { standsFor } from "../stands.ts";

const CALL = ["projects.members.set", { projectId: "prj_1", principal: "usr_noah", role: "member" }] as const;
const person = { principal: { kind: "person", id: "usr_olivia" } };
type Along = { id: string; title: string | null; from: string[] }[];
function world(first: Along) {
  let along: Along | null = first;
  const h = harness({ wordsAlong: async () => { if (along === null) throw new Error("not now"); return along; } });
  return { set: (a: Along | null) => (along = a), look: (who: typeof person = person) => standsFor(h.ctxFor("gate.park", { id: "usr_olivia" }), ...CALL, who) };
}
const task = (id: string, title: string | null = id, from = ["record/rec_h/usr_olivia"]) => ({ id, title, from });

test("the card names every task that goes along, and counts those the person can not open", async () => {
  const w = world([task("tsk_1", "Prepare"), task("tsk_2", null)]);
  assert.deepEqual((await w.look()).about, ["Tasks with private words (2): Prepare, 1 you can not open"]);
  const many = world(Array.from({ length: 40 }, (_, i) => task(`tsk_${i}`, `Task ${i}.`)));
  assert.match((await many.look()).about.join(" "), /Task 0\..*Task 39\./, "none is left out");
});

test("a task put there later, or one with words from somewhere new, changes the mark; the same tasks do not", async () => {
  const w = world([]);
  const none = await w.look();
  assert.deepEqual(none.about, []);
  w.set([task("tsk_1")]);
  const one = await w.look();
  assert.notEqual(one.mark, none.mark);
  assert.equal((await w.look()).mark, one.mark);
  w.set([task("tsk_1"), task("tsk_2")]);
  assert.notEqual((await w.look()).mark, one.mark);
  w.set([task("tsk_1", "tsk_1", ["record/rec_h/usr_olivia", "task/tsk_9/usr_olivia"])]);
  assert.notEqual((await w.look()).mark, one.mark);
});

test("when it can not be told, nothing goes out on it", async () => {
  const w = world([]);
  assert.equal((await w.look()).unread, false);
  w.set(null);
  assert.equal((await w.look()).unread, true);
});

test("a question that runs as the agent keeps its own check, at the door", async () => {
  const w = world([task("tsk_1")]);
  assert.deepEqual((await w.look({ principal: { kind: "agent", id: "agt_1" } })).about, []);
});
