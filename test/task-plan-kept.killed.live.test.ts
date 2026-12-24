// A plan is there with all its tasks or not at all, and a task given to somebody else is given and told or neither, on a real server that is killed while it writes them.
import test from "node:test";
import type { TestContext } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import type { Daemon } from "../host/src/daemon/daemon.ts";
import { boot, call, connect, seededDir, standIn } from "./memory-live-kit.ts";
import { hold } from "./support/message-kill-server.ts";

const olivia = { kind: "person", id: "usr_olivia" };
type Row = { id: string; title: string };

/** Make what is needed, kill the server at `point` inside `cut`, and start it again. */
async function killed(
  t: TestContext,
  point: string,
  cut: (d: Parameters<typeof call>[0], dir: string, arm: () => void) => Promise<unknown>,
): Promise<Daemon> {
  const dir = seededDir();
  const { child, d, gone } = await hold(dir);
  let next: Daemon | undefined;
  t.after(async () => {
    child.kill("SIGKILL");
    await next?.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  await connect(d);
  const at = path.join(dir, "kill-at");
  await cut(d, dir, () => fs.writeFileSync(at, point)).catch((e: unknown) =>
    assert.match(String(e), /fetch failed|ECONNRESET|ECONNREFUSED|socket|terminated/),
  );
  const late = setTimeout(() => child.kill("SIGTERM"), 20_000);
  assert.equal(await gone, "SIGKILL", "the server was killed at the moment this test is about");
  clearTimeout(late);
  fs.rmSync(at);
  return (next = await boot(dir, standIn, undefined, { now: () => Date.now() }));
}
const listed = async (d: Daemon): Promise<Row[]> => {
  const r = await call(d, "tasks.list", { scope: "all", limit: 50 });
  assert.equal(r.status, 200);
  return r.data.tasks as Row[];
};
const types = async (d: Daemon, taskId: string): Promise<string[]> => {
  const h = await call(d, "tasks.history", { taskId, limit: 50 });
  assert.equal(h.status, 200, JSON.stringify(h.data));
  return (Object.values(h.data).find(Array.isArray) as Array<{ type: string }>).map((x) => x.type);
};
const plan = {
  parent: { title: "Move the office", assigned: olivia },
  children: [
    { key: "a", title: "Book the van", assigned: olivia },
    { key: "b", title: "Pack the books", assigned: olivia, dependsOn: ["a"] },
  ],
};
const TITLES = ["Book the van", "Move the office", "Pack the books"];

for (const [point, what, kept] of [
  ["task-owed", "half written", 0],
  ["task-half", "written without its history", 0],
  ["task", "saved, not announced yet", 3],
] as const)
  test(`the server is killed when a plan is ${what}: nothing is left that cannot be opened, and asking again completes it`, { timeout: 240_000 }, async (t) => {
    const up = await killed(t, point, async (d, _dir, arm) => {
      arm();
      await call(d, "tasks.plan", { ...plan, idempotencyKey: "pl-1" });
    });
    const mine = async (): Promise<Row[]> => (await listed(up)).filter((x) => TITLES.includes(x.title));
    assert.equal((await mine()).length, kept);
    const again = await call(up, "tasks.plan", { ...plan, idempotencyKey: "pl-2" });
    assert.equal(again.status, 200, JSON.stringify(again.data));
    const all = await mine();
    assert.deepEqual(all.map((x) => x.title).sort(), TITLES);
    for (const { id: taskId } of all) {
      assert.equal((await call(up, "tasks.get", { taskId })).status, 200);
      const h = await types(up, taskId);
      assert.ok(h.includes("created") && h.includes("assigned"), JSON.stringify(h));
      assert.equal((await call(up, "tasks.update", { taskId, priority: "high", idempotencyKey: `up-${taskId}` })).status, 200);
    }
  });

test("the server is killed while a task is edited: the edit is kept with its history or not at all", { timeout: 240_000 }, async (t) => {
  let taskId = "";
  const up = await killed(t, "task-half", async (d, _dir, arm) => {
    const made = await call(d, "tasks.create", { title: "Order the paper", assigned: olivia, idempotencyKey: "ed-1" });
    taskId = (made.data.task as Row).id;
    arm();
    await call(d, "tasks.update", { taskId, title: "Order more paper", idempotencyKey: "ed-2" });
  });
  const got = await call(up, "tasks.get", { taskId });
  assert.equal(got.status, 200);
  assert.equal((got.data.task as Row).title, "Order the paper");
  assert.ok(!(await types(up, taskId)).includes("updated"));
});
