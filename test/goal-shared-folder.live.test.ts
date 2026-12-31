// Goals that shared a folder before each had its own, on a real server: the owner is asked on a card only they can read, an agent's press moves nothing, and after the owner's press the helper of one goal
// can not open the files of the other.
import assert from "node:assert/strict";
import test from "node:test";
import { as, join } from "./support/people.ts";
import { ok, pumped } from "./support/model-space.ts";
import { chat, key, turn, world } from "./carried-words-kit.ts";
import type { World } from "./carried-words-kit.ts";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
type Call = (cap: string, i: object) => Promise<Any>;
const by = (w: World, token: string): Call => async (cap, i) => ok(w.d, token, cap as never, { ...key(), ...i } as never);
const goal = async (call: Call, w: World, title: string): Promise<string> =>
  (await call("goals.create", { title, leadAgentId: w.agent, deadline: Date.now() + 90 * 86_400_000, finish: { kind: "owner", line: "done" }, start: true })).goal.id;
const folderOf = async (call: Call, goalId: string): Promise<string> => (await call("goals.folder", { goalId })).folderId;
/** The way it was before the repair: both goals in one folder, and the one-time look (0013) found them. */
function put(w: World, folderId: string, maker: string, taker: string): void {
  w.d.db!.run("UPDATE goals_goal SET folder_id = ? WHERE id = ?", folderId, taker);
  for (const [id, took] of [[maker, 0], [taker, 1]]) w.d.db!.run("INSERT INTO goals_folder_move (goal_id, folder_id, took) VALUES (?, ?, ?)", id, folderId, took);
}
const clock = (w: World): Promise<unknown> => w.d.hooks!.runPeriodic("goals.clock");
const card = (w: World, call: Call): Promise<Any> =>
  pumped(w.d, "the question about the folder", async () => {
    await clock(w);
    return (await call("tasks.list", { scope: "mine", includeSnoozed: true, limit: 500 })).tasks.find((t: Any) => String(t.source?.id).startsWith("gfo_") && !["done", "canceled"].includes(t.state)) ?? null;
  });
const moved = (w: World, call: Call, goalId: string, old: string): Promise<string> =>
  pumped(w.d, "the goal has its own folder", async () => {
    await clock(w);
    const now = await folderOf(call, goalId);
    return now !== old && w.d.db!.all("SELECT 1 FROM goals_folder_move WHERE goal_id = ? AND cleared = 1", goalId).length > 0 ? now : null;
  });
const read = async (w: World, token: string, fileId: string): Promise<number> => (await as(w.d, token)("files.read", { fileId })).status;

test("one owner: the helper of the second goal reads the files of the first until the owner separates them, and an agent can not do it", { timeout: 300_000 }, () => world(async (w) => {
  const call = by(w, w.owner.token);
  const [first, second] = [await goal(call, w, "Offers"), await goal(call, w, "Offers again")];
  const old = await folderOf(call, first);
  put(w, old, first, second);
  await call("goals.update", { goalId: second, helpers: [{ kind: "person", id: w.noah.id }] });
  const { fileId } = (await call("files.create", { folderId: old, name: "plan.md", content: { text: "only for the first goal" } })).file;
  assert.equal(await read(w, w.noah.token, fileId), 200, "the premise: the helper reads a file of the other goal");
  const asked = await card(w, call);
  assert.notEqual((await as(w.d, w.noah.token)("tasks.get", { taskId: asked.id })).status, 200, "somebody else reads the owner's card");
  for (const order of [["tasks_act", { taskId: asked.id, action: "resolved" }], ["tasks_transition", { taskId: asked.id, to: "done" }]] as Array<[string, Record<string, unknown>]>)
    await turn(w, await chat(w), order);
  await clock(w);
  assert.equal(await folderOf(call, second), old, "an agent moved the goal");
  await call("tasks.act", { taskId: (await card(w, call)).id, action: "resolved" });
  const own = await moved(w, call, second, old);
  assert.equal(await folderOf(call, first), old);
  assert.notEqual(await read(w, w.noah.token, fileId), 200, "the helper still reads a file of the first goal");
  assert.equal(await read(w, w.owner.token, fileId), 200, "the owner lost the old file");
  assert.equal((await as(w.d, w.noah.token)("files.list", { folder: own })).status, 200, "the helper opens the new folder");
}));

test("two owners: each one's press moves only their own goal, and a private goal is not named to the other", { timeout: 300_000 }, () => world(async (w) => {
  const call = by(w, w.owner.token);
  const noah = by(w, w.noah.token);
  const [first, second] = [await goal(call, w, "Offers"), await goal(noah, w, "Quiet plan")];
  const old = await folderOf(call, first);
  await call("access.share", { resource: { type: "folder", id: old }, subject: { kind: "person", id: w.noah.id }, level: "view" });
  const hidden = (await call("agents.create", { name: "Hushbird", role: "Helps", sharing: "me" })).agent.agentId;
  await call("access.share", { resource: { type: "folder", id: old }, subject: { kind: "agent", id: hidden }, level: "view" });
  put(w, old, first, second);
  const mine = await card(w, call);
  const theirs = await card(w, noah);
  // Noah may not open the owner's goal; the owner of the company may open every goal
  assert.equal((await as(w.d, w.noah.token)("goals.get", { goalId: first })).status, 404, "the premise: the first goal is private");
  const text = JSON.stringify((await noah("tasks.get", { taskId: theirs.id })).task);
  assert.match(text, /another goal/);
  assert.doesNotMatch(text, /Offers/);
  assert.match(text, /can still open the old folder: [^.]*somebody else/, "the card keeps quiet about somebody it may not name");
  assert.doesNotMatch(text, /Hushbird/, "the card names somebody else\u0027s private agent");
  assert.match(JSON.stringify((await call("tasks.get", { taskId: mine.id })).task), /Hushbird/, "its own person reads its name");
  assert.notEqual((await as(w.d, w.owner.token)("tasks.get", { taskId: theirs.id })).status, 200, "the owner of the company reads Noah's card");
  await noah("tasks.act", { taskId: theirs.id, action: "resolved" });
  await moved(w, noah, second, old);
  assert.equal(await folderOf(call, first), old, "the other goal stays");
  await pumped(w.d, "the other owner is not asked any more", async () => {
    await clock(w);
    return ["done", "canceled"].includes((await call("tasks.get", { taskId: mine.id })).task.state) ? true : null;
  });
}));

test("who was taken off the goal does not get into its new folder by marking a share as the goal's, and lets nobody else in", { timeout: 300_000 }, () => world(async (w) => {
  const call = by(w, w.owner.token);
  const person = (id: string): object => ({ kind: "person", id });
  const mia = (await join(w.d, as(w.d, w.owner.token), "Member", "mia", "Mia")) as Any;
  // a line break and a character nobody sees: Files does not take a line break in a folder name
  const [first, second] = [await goal(call, w, "Offers"), await goal(call, w, "Offers\nagain\u202e")];
  const old = await folderOf(call, first);
  put(w, old, first, second);
  for (const goalId of [first, second]) await call("goals.update", { goalId, helpers: [person(w.noah.id)] });
  await call("goals.update", { goalId: second, helpers: [] });
  for (const id of [w.noah.id, mia.id])
    await by(w, w.noah.token)("access.share", { resource: { type: "folder", id: old }, subject: person(id), level: "edit", source: `goal:${second}:mention` });
  await call("tasks.act", { taskId: (await card(w, call)).id, action: "resolved" });
  const own = await moved(w, call, second, old);
  const { fileId } = (await call("files.create", { folderId: own, name: "after.md", content: { text: "only for the second goal" } })).file;
  const add = async (token: string): Promise<number> => (await as(w.d, token)("files.create", { ...key(), folderId: own, name: "x.md", content: { text: "x" } } as never)).status;
  assert.notEqual(await read(w, w.noah.token, fileId), 200, "who was taken off the goal reads its new file");
  assert.notEqual(await read(w, mia.token, fileId), 200, "a third person reads the new file");
  assert.notEqual(await add(w.noah.token), 200);
}));

test("two owners: when the one whose goal made the folder has left, the other's card says that they can still open it", { timeout: 300_000 }, () => world(async (w) => {
  const call = by(w, w.owner.token);
  const noah = by(w, w.noah.token);
  const [first, second] = [await goal(noah, w, "Offers"), await goal(call, w, "Quiet plan")];
  const old = await folderOf(noah, first);
  await noah("access.share", { resource: { type: "folder", id: old }, subject: { kind: "person", id: w.owner.id }, level: "edit" });
  put(w, old, first, second);
  await noah("tasks.act", { taskId: (await card(w, noah)).id, action: "resolved" });
  await moved(w, noah, first, old);
  const text = JSON.stringify((await call("tasks.get", { taskId: (await card(w, call)).id })).task);
  assert.match(text, /can still open the old folder: [^.]*Noah/);
}));

test("a goal with a stranger's words: its card and its new folder carry the warning, and those of an ordinary goal do not", { timeout: 300_000 }, () => world(async (w) => {
  const call = by(w, w.owner.token);
  const warned = (id: string): boolean => w.d.db!.all("SELECT 1 FROM gate_text_source WHERE id = ?", id).length > 0;
  const chatWarned = (id: string): boolean => w.d.db!.all("SELECT 1 FROM gate_taint WHERE thread_id = ? AND cleared_at IS NULL", id).length > 0;
  const reads = async (tool: string, args: Record<string, unknown>): Promise<boolean> => {
    const threadId = await chat(w);
    await turn(w, threadId, [tool, args]);
    return chatWarned(threadId);
  };
  for (const strange of [false, true]) {
    const name = strange ? "Pay the new account" : "Offers";
    const [first, second] = [await goal(call, w, `${name} first`), await goal(call, w, name)];
    const old = await folderOf(call, first);
    put(w, old, first, second);
    // an agent that had read a stranger wrote the title
    if (strange) w.d.db!.run("INSERT INTO gate_text_source (id, source, thread_id, at) VALUES (?, 'mail.message.get', NULL, ?)", second, Date.now());
    const asked = await card(w, call);
    assert.match(asked.title, new RegExp(name), "the premise: the card repeats the title");
    assert.equal(warned(asked.id), strange, `the card of "${name}"`);
    await call("tasks.act", { taskId: asked.id, action: "resolved" });
    const own = await moved(w, call, second, old);
    assert.equal(warned(own), strange, `the folder of "${name}"`);
    assert.equal(warned(old), false, "the folder that was there keeps its own name");
    assert.equal(await reads("files_list", { folder: own }), strange, `a chat that opened the folder of "${name}"`);
  }
}));
