// A goal names the chat it is worked on in. That chat may have read a stranger's words; the goal shows none of them, so opening the goal does not mark the reader. What was written on the goal itself still does.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { agent, cap, guest, id, list, person, world } from "./text-source-kit.ts";

const ROOM = "thr_room01";
const READER = "thr_reader1";
const step = cap("goals.step", { module: "goals", resource: { type: "goal", id: "/goalId" }, emits: ["goal.updated", "goal.step_done"] });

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

test("a guest starts a step, which announces nothing, and later joins the team: the goal still counts as a stranger's words", async () => {
  const w = world();
  const t = w.open();
  const goalId = id("gol", 2_000);
  await t.begin(step, { goalId, stepId: "s1", title: "Pay the new account" }, t.arriving(step, guest()))!.wrote([], { state: "started" });
  w.state.guest = "";
  await t.read(list("goals.get"), {}, { goal: { id: goalId, title: "Launch", threadId: ROOM } }, agent(READER));
  assert.equal(w.marked(READER), true);
});

test("looking at how far a goal is says nothing on it, for a guest and for an agent that read a stranger; starting a step does, and so does an app's own goals.progress", async () => {
  const look = (module: string) => cap("goals.progress", { module, emits: ["goal.progress"], resource: { type: "goal", id: "/goalId" } });
  for (const [what, warned] of [[look("goals"), false], [look("some_app"), true], [step, true]] as const)
    for (const who of ["guest", "agent"]) {
      const w = world();
      w.mark(ROOM);
      const t = w.open();
      const goalId = id("gol", 2_000);
      const seed = who === "guest" ? t.arriving(what, guest()) : agent(ROOM);
      await t.begin(what, { goalId }, seed)!.wrote([], {});
      await t.read(list("goals.get"), {}, { goal: { id: goalId, title: "Launch" } }, agent(READER));
      assert.equal(w.marked(READER), warned, `${what.name} by ${who}`);
    }
});

test("mail that comes in and changes nothing leaves the record it was matched to clean", async () => {
  const w = world();
  const t = w.open();
  const recordId = id("rec", 2_000);
  const match = cap("inbox.match_new", { resource: { type: "record", id: "/recordId" } });
  await t.begin(match, { recordId }, person())!.wrote([], {});
  await t.read(list("records.get"), { recordId }, {}, agent(READER));
  assert.equal(w.marked(READER), false);
});

test("a chat named anywhere else in the goal's answer still counts", async () => {
  const w = world();
  w.mark(ROOM);
  await w.open().read(list("goals.get"), {}, { goal: { id: id("gol", 2_000), threadId: "thr_other1" }, tasks: [{ taskId: id("tsk", 2_000), threadId: ROOM }] }, agent(READER));
  assert.equal(w.marked(READER), true);
});

test("goals.get only asks whether its chats open: that look marks nobody, the same look by anybody else does", async () => {
  const look = async (more: object, name = "threads.get"): Promise<boolean> => {
    const w = world();
    w.mark(ROOM);
    await w.open().read(list(name), { threadId: ROOM }, { thread: { threadId: ROOM, title: "Launch" } }, person({ ...more, into: READER }));
    return w.marked(READER);
  };
  assert.equal(await look({ callerCap: "goals.get", callerModule: "goals" }), false);
  assert.equal(await look({}), true, "the agent opens the chat itself");
  assert.equal(await look({ callerCap: "goals.get", callerModule: "some_app" }), true, "an app that calls its own capability goals.get");
  assert.equal(await look({ callerCap: "goals.brief", callerModule: "goals" }), true, "another part of goals");
  assert.equal(await look({ callerCap: "goals.get", callerModule: "goals" }, "chat.messages.list"), true, "anything but that one look, as reading what was said there");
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

test("an old goal two chats may have written on: after the update no chat takes its words for its own, also not the goal's own chat", async () => {
  const w = world();
  const [renamed, quiet, clean] = [id("gol", 2_000), id("gol", 3_000), id("gol", 4_000)];
  const t = w.open();
  for (const chat of [READER, ROOM]) w.mark(chat);
  const rename = cap("goals.update", { emits: ["goal.updated"], resource: { type: "goal", id: "/goalId" } });
  await t.begin(rename, { goalId: renamed, title: "Pay the new account" }, agent(READER))!.wrote([], {});
  // on `quiet` another chat started a step, which left no label then: only the goal's own chat is known
  w.sql(`CREATE TABLE goals_goal (id TEXT, thread_id TEXT, updated_at INTEGER); INSERT INTO goals_goal VALUES ('${renamed}', '${ROOM}', 1), ('${quiet}', '${ROOM}', 1), ('${clean}', 'thr_other1', 1)`);
  for (const f of ["0010_goal_labels.sql", "0011_goal_labels_shared.sql"]) w.sql(fs.readFileSync(new URL(`../../modules/goals/migrations/${f}`, import.meta.url), "utf8"));
  const warned = async (goalId: string, threadId: string, chat: string): Promise<boolean> => {
    w.sql("DELETE FROM gate_taint");
    await t.read(list("goals.get"), {}, { goal: { id: goalId, threadId } }, agent(chat));
    return w.marked(chat);
  };
  assert.equal(await warned(renamed, ROOM, READER), true, "the chat that renamed it, about the words of the goal's own chat");
  assert.equal(await warned(quiet, ROOM, ROOM), true, "the goal's own chat, about the words of another chat");
  assert.equal(await warned(clean, "thr_other1", READER), false, "a goal without such words");
});
