// A goal hands out the chat each piece of its plan was worked on in, so a press on it opens that chat: and only to someone who may open it.
import test from "node:test";
import assert from "node:assert/strict";
import { labGoal, owner, step, world } from "../fixtures/world.ts";

type Line = { title: string; threadId?: string };

async function started(shut: string[] = []) {
  const asked: string[] = [];
  const w = world({
    count: 120,
    fakes: {
      "threads.get": (i) => {
        asked.push(String(i.threadId));
        if (shut.includes(String(i.threadId))) throw new Error("not yours to open");
        return { thread: { threadId: i.threadId } };
      },
    },
  });
  const { goal } = await w.call("goals.create", labGoal({ plan: [step("one", "First"), step("two", "Second")] }));
  const task = (title: string) =>
    [...w.state.tasks.values()].find((t) => t.title === title)! as { threadId?: string; workerThread?: string };
  const read = async (): Promise<Line[]> =>
    ((await w.call("goals.get", { goalId: goal.id }, owner)) as { tasks: Line[] }).tasks;
  const of = async (title: string) => (await read()).find((t) => t.title === title)?.threadId;
  return { task, of, read, asked, goal, shut, call: w.call };
}

test("a piece of the plan names the chat it was worked on in, else the chat it was given in", async () => {
  const s = await started();
  Object.assign(s.task("First"), { workerThread: "thr_work", threadId: "thr_given" });
  Object.assign(s.task("Second"), { threadId: "thr_given" });
  assert.equal(await s.of("First"), "thr_work");
  assert.equal(await s.of("Second"), "thr_given");
});

test("a chat the reader may not open is not named", async () => {
  const s = await started(["thr_work", "thr_shut"]);
  Object.assign(s.task("First"), { workerThread: "thr_work", threadId: "thr_given" });
  Object.assign(s.task("Second"), { workerThread: "thr_shut", threadId: undefined });
  assert.equal(await s.of("First"), "thr_given", "the next chat that opens");
  assert.equal(await s.of("Second"), undefined);
});

test("a chat that several pieces share is asked about once", async () => {
  const s = await started();
  Object.assign(s.task("First"), { workerThread: "thr_same" });
  Object.assign(s.task("Second"), { workerThread: "thr_same" });
  await s.read();
  assert.equal(s.asked.filter((x) => x === "thr_same").length, 1);
});

test("the goal\u2019s own chat is not named to someone who may not open it, and the goal still opens", async () => {
  const s = await started(["thr_shut"]);
  const own = async (): Promise<string | undefined> =>
    ((await s.call("goals.get", { goalId: s.goal.id }, owner)) as { goal: { threadId?: string } }).goal.threadId;
  const was = await own();
  assert.ok(was, "the owner may open it");
  s.shut.push(was);
  assert.equal(await own(), undefined);
});

test("work that stopped because its goal was stopped is told apart from a step withdrawn before", async () => {
  const s = await started();
  Object.assign(s.task("First"), { state: "canceled", updatedAt: 1 });
  await s.call("goals.stop", { goalId: s.goal.id }, owner);
  Object.assign(s.task("Second"), { updatedAt: Number.MAX_SAFE_INTEGER });
  const lines = (await s.read()) as (Line & { state: string; left?: boolean })[];
  assert.deepEqual(
    lines.map((t) => [t.title, t.state, t.left]),
    [
      ["First", "canceled", undefined],
      ["Second", "canceled", true],
    ],
  );
});
