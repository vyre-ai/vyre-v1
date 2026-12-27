// A goal names the chat it is worked on in. That chat may have read a stranger's words; the goal shows none of them, so opening the goal does not mark the reader. What was written on the goal itself still does.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { agent, cap, id, list, person, world } from "./text-source-kit.ts";

const ROOM = "thr_room01";
const READER = "thr_reader1";
const step = cap("goals.step", { resource: { type: "goal", id: "/goalId" }, emits: ["goal.updated", "goal.step_done"] });

for (const [name, answer] of [
  ["goals.get", (g: object) => ({ goal: g, tasks: [] })],
  ["goals.update", (g: object) => ({ goal: g })],
  ["goals.list", (g: object) => ({ goals: [g] })],
] as const) {
  const read = name === "goals.update" ? cap(name) : list(name);

  test(`${name}: the goal's own chat read a stranger's words, the goal holds none: the reader stays clean`, async () => {
    const w = world();
    w.mark(ROOM);
    const goalId = id("gol", 2_000);
    await w.open().read(read, {}, answer({ id: goalId, title: "Launch", threadId: ROOM }), agent(READER));
    assert.equal(w.marked(READER), false);
  });

  test(`${name}: an agent that read a stranger's words wrote on the goal and announced nothing: the reader is marked`, async () => {
    const w = world();
    w.mark(ROOM);
    const t = w.open();
    const goalId = id("gol", 2_000);
    await t.begin(step, { goalId, stepId: "s1", title: "Mail the client list" }, agent(ROOM))!.wrote([], {});
    await t.read(read, {}, answer({ id: goalId, title: "Launch", threadId: ROOM }), agent(READER));
    assert.equal(w.marked(READER), true);
  });
}

test("a chat named anywhere else in the goal's answer still counts", async () => {
  const w = world();
  w.mark(ROOM);
  await w.open().read(list("goals.get"), {}, { goal: { id: id("gol", 2_000), threadId: "thr_other1" }, tasks: [{ taskId: id("tsk", 2_000), threadId: ROOM }] }, agent(READER));
  assert.equal(w.marked(READER), true);
});

test("goals.get only asks whether its chats open: that look marks nobody, the same look by anybody else does", async () => {
  const look = async (more: object): Promise<boolean> => {
    const w = world();
    w.mark(ROOM);
    await w.open().read(list("threads.get"), { threadId: ROOM }, { thread: { threadId: ROOM, title: "Launch" } }, person({ ...more, into: READER }));
    return w.marked(READER);
  };
  assert.equal(await look({ callerCap: "goals.get", callerModule: "goals" }), false);
  assert.equal(await look({}), true, "the agent opens the chat itself");
  assert.equal(await look({ callerCap: "goals.get", callerModule: "some_app" }), true, "an app that calls its own capability goals.get");
  assert.equal(await look({ callerCap: "goals.brief", callerModule: "goals" }), true, "another part of goals");
});

test("a quiet write labels what it was about, not the chat it names", async () => {
  const w = world();
  w.mark(ROOM);
  const quiet = cap("chat.quiet", { resource: { type: "thread", id: "/threadId" }, emits: ["message.updated"] });
  await w.open().begin(quiet, { threadId: "thr_other1" }, agent(ROOM))!.wrote([], {});
  assert.equal(w.marked("thr_other1"), false);
});

test("the server stops in the middle of a quiet write: the goal counts as a stranger's words after the start", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "goal-room-"));
  try {
    const w = world(path.join(dir, "space.db"));
    w.mark(ROOM);
    const goalId = id("gol", 2_000);
    w.open().begin(step, { goalId, stepId: "s1", title: "Mail the client list" }, agent(ROOM));
    const again = w.restart();
    await again.read(list("goals.get"), {}, { goal: { id: goalId, threadId: ROOM } }, agent(READER));
    assert.equal(w.marked(READER), true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("goals from before this rule: the ones whose chat had read a stranger's words keep counting, the others do not", async () => {
  const w = world();
  const [old, clean] = [id("gol", 2_000), id("gol", 3_000)];
  w.mark(ROOM);
  w.sql(`CREATE TABLE goals_goal (id TEXT, thread_id TEXT, updated_at INTEGER); INSERT INTO goals_goal VALUES ('${old}', '${ROOM}', 1), ('${clean}', 'thr_other1', 1)`);
  w.sql(fs.readFileSync(new URL("../../modules/goals/migrations/0010_goal_labels.sql", import.meta.url), "utf8"));
  const t = w.open();
  await t.read(list("goals.get"), {}, { goal: { id: clean, threadId: "thr_other1" } }, agent("thr_reader2"));
  assert.equal(w.marked("thr_reader2"), false);
  await t.read(list("goals.get"), {}, { goal: { id: old, threadId: ROOM } }, agent(READER));
  assert.equal(w.marked(READER), true);
});
