// Goals that shared a folder before each had its own: each owner is asked once, only their own press moves their goals, and nobody keeps access that the goal gave on the old folder.
import test from "node:test";
import assert from "node:assert/strict";
import { ALINA, HELPER, OWNER, STRANGER, labGoal, world } from "../fixtures/world.ts";
import type { World } from "../fixtures/world.ts";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const alina = { id: ALINA, kind: "person" as const, origin: "user" };
const NOAH = "usr_noah";
const folderOf = (w: World, id: string): string => (w.db.all("SELECT folder_id FROM goals_goal WHERE id = ?", id) as Any)[0].folder_id;
const cards = (w: World, person = OWNER): Any[] =>
  [...w.state.tasks.values()].filter((t) => String(t.source?.["id"]).startsWith("gfo_") && t.assigned?.["id"] === person && !["done", "canceled"].includes(t.state));
/** Who the goal let into a folder. */
const inside = (w: World, folderId: string, goalId: string): string[] =>
  w.state.shares.filter((s) => s.resource["id"] === folderId && s.source.startsWith(`goal:${goalId}`)).map((s) => s.subject["id"]).sort();
/** The owner presses, or whoever is named. */
async function press(w: World, taskId: string, to = "done", movedBy: object = { kind: "person", id: OWNER }): Promise<void> {
  w.state.tasks.get(taskId)!.state = to;
  await w.task("task.transitioned", taskId, { to, movedBy });
}
/** Puts goals in the folder of the first, the way it was before the repair. */
async function shared(w: World, ...who: Array<{ by?: typeof alina; over?: object }>): Promise<{ ids: string[]; old: string }> {
  const ids: string[] = [];
  for (const [n, { by, over }] of who.entries())
    ids.push((await w.call("goals.create", labGoal({ title: `Goal ${n + 1}`, helpers: [], idempotencyKey: `k${n}`, ...over }), by)).goal.id);
  const old = folderOf(w, ids[0]!);
  for (const [n, id] of ids.entries()) {
    const was = folderOf(w, id);
    for (const s of w.state.shares) if (s.resource["id"] === was) s.resource = { type: "folder", id: old };
    w.db.run("UPDATE goals_goal SET folder_id = ? WHERE id = ?", old, id);
    w.db.run("INSERT INTO goals_folder_move (goal_id, folder_id, took) VALUES (?, ?, ?)", id, old, n === 0 ? 0 : 1);
  }
  return { ids, old };
}
const noah = { over: { helpers: [{ kind: "person", id: NOAH }] } };

test("one owner: nothing moves before the press, and then the goal that took the folder gets its own and its people leave the old one", async () => {
  const w = world({ count: 10 });
  const { ids: [first, second], old } = (await shared(w, {}, noah)) as Any;
  await w.sweep();
  await w.sweep();
  const [card, ...more] = cards(w);
  assert.equal(more.length, 0, "asked once");
  assert.match(card.summary, /"Goal 2" shares a folder in Files with "Goal 1"/);
  assert.deepEqual([folderOf(w, first), folderOf(w, second)], [old, old]);
  await press(w, card.id);
  const own = folderOf(w, second);
  assert.notEqual(own, old);
  assert.equal(folderOf(w, first), old, "the goal that made the folder keeps it");
  assert.deepEqual(inside(w, old, second), []);
  assert.deepEqual(inside(w, own, second), ["agt_lead", NOAH, OWNER].sort());
  assert.ok(inside(w, old, first).includes(OWNER), "the first goal lost nothing");
  await w.sweep();
  assert.equal(cards(w).length, 0, "and it is over");
});

test("two owners: a press moves only the goals of who pressed, and the other's goal is not named", async () => {
  const w = world({ count: 10 });
  const { ids: [first, second], old } = (await shared(w, {}, { by: alina, over: { title: "Secret plan" } })) as Any;
  await w.sweep();
  assert.match(cards(w)[0].summary, /with another goal\./);
  assert.doesNotMatch(cards(w)[0].summary, /Secret/);
  const hers = cards(w, ALINA)[0];
  await press(w, cards(w)[0].id);
  assert.notEqual(folderOf(w, first), old, "also the goal that made the folder: somebody else's goal is in it");
  assert.equal(folderOf(w, second), old);
  // hers said something that is no longer true
  assert.equal(w.state.tasks.get(hers.id)!.state, "canceled");
  await press(w, cards(w, ALINA)[0].id, "done", { kind: "person", id: ALINA });
  assert.notEqual(folderOf(w, second), old);
  assert.notEqual(folderOf(w, second), folderOf(w, first));
});

test("two owners: when the other has left, the goal that made the folder stays and its owner is not asked any more", async () => {
  const w = world({ count: 10 });
  const { ids: [first], old } = (await shared(w, {}, { by: alina })) as Any;
  await w.sweep();
  await press(w, cards(w, ALINA)[0].id, "done", { kind: "person", id: ALINA });
  assert.equal(cards(w).length, 0);
  assert.equal(folderOf(w, first), old);
});

for (const [name, by] of Object.entries({
  "an agent": { kind: "agent", id: HELPER },
  "an agent for the owner": { kind: "agent", id: HELPER, actingFor: OWNER },
  "a call for the owner": { kind: "person", id: OWNER, actingFor: HELPER },
  "a call the owner said yes to": { kind: "person", id: OWNER, approvedBy: OWNER },
  "somebody else": { kind: "person", id: STRANGER },
  "the server": { kind: "service", id: "svc_host" },
  "nobody named": undefined,
}))
  for (const to of ["done", "canceled"])
    test(`${name} closes the card as ${to}: nothing moves, and the owner is asked again`, async () => {
      const w = world({ count: 10 });
      const { ids, old } = await shared(w, {}, {});
      await w.sweep();
      const card = cards(w)[0];
      w.state.tasks.get(card.id)!.state = to;
      await w.task("task.transitioned", card.id, { to, ...(by ? { movedBy: by } : {}) });
      assert.deepEqual(ids.map((id) => folderOf(w, id)), [old, old]);
      assert.equal(cards(w).length, 1);
      assert.notEqual(cards(w)[0].id, card.id);
    });

test("a goal an agent is at work on waits, and moves when the agent has finished", async () => {
  const w = world({ count: 10 });
  const { ids: [, second], old } = (await shared(w, {}, {})) as Any;
  await w.sweep();
  w.state.running = [(await w.call("goals.get", { goalId: second })).goal.threadId];
  const folders = w.state.folders.size;
  await press(w, cards(w)[0].id);
  assert.equal(folderOf(w, second), old);
  assert.equal(w.state.folders.size, folders, "no folder is made early");
  w.state.running = [];
  await w.sweep();
  assert.notEqual(folderOf(w, second), old);
});

test("when it can not be seen whether an agent is at work, the goal waits", async () => {
  let fails = true;
  const w = world({ count: 10, fakes: { "engine.turns.running": () => { if (fails) throw new Error("away"); return { turns: [] }; } } });
  const { ids: [, second], old } = (await shared(w, {}, {})) as Any;
  await w.sweep();
  await press(w, cards(w)[0].id);
  assert.equal(folderOf(w, second), old);
  fails = false;
  await w.sweep();
  assert.notEqual(folderOf(w, second), old);
});

for (const cap of ["files.folder.create", "access.unshare", "access.share"])
  test(`a stop at ${cap} is finished by the next look, with one folder and nobody left in the old one`, async () => {
    const w = world({ count: 10 });
    const { ids: [, second], old } = (await shared(w, {}, noah)) as Any;
    await w.sweep();
    const fakes = w.fake;
    const real = fakes[cap]!;
    const folders = w.state.folders.size;
    fakes[cap] = () => { throw new Error("stopped"); };
    await press(w, cards(w)[0].id);
    assert.ok(inside(w, old, second).includes(NOAH), "the premise: it did not finish");
    fakes[cap] = real;
    await w.sweep();
    assert.notEqual(folderOf(w, second), old);
    assert.deepEqual(inside(w, old, second), []);
    assert.ok(inside(w, folderOf(w, second), second).includes(NOAH));
    assert.equal(w.state.folders.size, folders + 1);
  });

test("work that had begun before the move and saves the goal with its old folder does not bring it back", async () => {
  const w = world({ count: 10 });
  const { ids: [, second], old } = (await shared(w, {}, noah)) as Any;
  await w.sweep();
  await press(w, cards(w)[0].id);
  const own = folderOf(w, second);
  w.db.run("UPDATE goals_goal SET folder_id = ? WHERE id = ?", old, second);
  marked(w, old, second, STRANGER);
  assert.ok(inside(w, old, second).includes(STRANGER), "the premise: an older version let them into the old folder for a mention");
  await w.sweep();
  assert.equal(folderOf(w, second), own);
  assert.deepEqual(inside(w, old, second), []);
  assert.ok(!inside(w, own, second).includes(STRANGER), "a share marked as a mention is not copied");
});

test("keep sharing: nothing moves and it is not asked again, until the owner opens the card again and says yes", async () => {
  const w = world({ count: 10 });
  const { ids: [, second], old } = (await shared(w, {}, {})) as Any;
  await w.sweep();
  const { id } = cards(w)[0];
  await press(w, id, "canceled");
  await w.sweep();
  assert.equal(folderOf(w, second), old);
  assert.equal(cards(w).length, 0);
  await press(w, id, "todo");
  assert.equal(cards(w).length, 1);
  await press(w, id);
  assert.notEqual(folderOf(w, second), old);
});

test("a goal that got a new owner is asked of the new one, and the press of the old one does nothing", async () => {
  const w = world({ count: 10 });
  const { ids: [, second], old } = (await shared(w, {}, {})) as Any;
  await w.sweep();
  const { id } = cards(w)[0];
  w.db.run("UPDATE goals_goal SET owner = ? WHERE id = ?", ALINA, second);
  await press(w, id);
  assert.equal(folderOf(w, second), old);
  assert.equal(cards(w, ALINA).length, 1);
});

/** What anybody who may share the old folder can do: a share that says the goal gave it. */
const marked = (w: World, folderId: string, goalId: string, id: string): void =>
  void w.state.shares.push({ id: `grt_${id}`, resource: { type: "folder", id: folderId }, subject: { kind: "person", id }, level: "edit", source: `goal:${goalId}:mention` });
const levelIn = (w: World, folderId: string, id: string): unknown => w.state.shares.find((s) => s.resource["id"] === folderId && s.subject["id"] === id)?.level;

test("a share that only says it came from the goal lets nobody into the new folder", async () => {
  const w = world({ count: 10 });
  const { ids: [, second], old } = (await shared(w, {}, {})) as Any;
  marked(w, old, second, STRANGER);
  await w.sweep();
  await press(w, cards(w)[0].id);
  const own = folderOf(w, second);
  assert.notEqual(own, old);
  assert.equal(levelIn(w, own, STRANGER), undefined);
  assert.equal(levelIn(w, old, STRANGER), undefined, "nor does it stay in the old one");
});

test("the card names who the old folder belongs to, when that is somebody else", async () => {
  const w = world({ count: 10 });
  const { old } = await shared(w, {}, {});
  w.state.folderOwner.set(old, ALINA);
  await w.sweep();
  assert.match(cards(w)[0].summary, new RegExp(`can still open the old folder: [^.]*Name of ${ALINA}`));
});
