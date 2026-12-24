// The server stops while it makes the item for a handed-on routine: after the restart the item is there, and only one, whether the first try had made it or not.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { connect, seededDir } from "./memory-live-kit.ts";
import { Month } from "./support/month.ts";

const O = "usr_olivia";
const N = "usr_noah";
interface Ask {
  id: string;
  state: string;
  taskId: string | null;
}

test("a server that stopped while making the item makes it after all, once", { timeout: 110_000 }, async () => {
  const dir = seededDir();
  const m = new Month(dir, 50);
  let n = 0;
  const ok = async <T>(who: string, cap: string, input: object): Promise<T> => {
    const r = await fetch(`${m.d.url}/v1/${cap.replaceAll(".", "/")}`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${who}` },
      body: JSON.stringify({ idempotencyKey: `cut${++n}`, ...input }),
    });
    const text = await r.text();
    assert.equal(r.status, 200, `${cap}: ${text.slice(0, 300)}`);
    return (JSON.parse(text) as { data: T }).data;
  };
  const askOf = (id: string) => m.rows<Ask>("SELECT id, state, taskId FROM agents_routine_ask WHERE routineId = ?", id)[0];
  const opened = async (id: string): Promise<Ask> => {
    for (const end = Date.now() + 15_000; Date.now() < end; await new Promise((r) => setTimeout(r, 100)))
      if (askOf(id)?.state === "open") return askOf(id)!;
    throw new Error("the item never came");
  };
  const write = (file: string, sql: string, ...args: Array<string | number>) => {
    const db = new DatabaseSync(path.join(dir, file));
    try {
      assert.equal(Number(db.prepare(sql).run(...args).changes), 1, sql);
    } finally {
      db.close();
    }
  };
  await m.start();
  try {
    await connect(m.d);
    const { agentId } = (await ok<{ agent: { agentId: string } }>(O, "agents.create", { name: "Ann", sharing: "me" })).agent;
    await ok(O, "access.share", { resource: { type: "agent", id: agentId }, subject: { kind: "person", id: N }, level: "use" });
    for (const made of [true, false]) {
      const { routineId } = (
        await ok<{ routine: { routineId: string } }>(O, "agents.routine.save", { agentId, title: "Daily", cron: "0 9 * * *", prompt: "Send the numbers." })
      ).routine;
      await ok(O, "agents.routine.delegate", { agentId, routineId, to: { kind: "person", id: N } });
      const first = await opened(routineId);
      await m.kill();
      // what a stop in the middle leaves behind: the call is written down as begun, its answer is not, and the routine's item is still wanted
      write(
        "events.db",
        `UPDATE idempotency SET result = CAST(json_set(CAST(result AS TEXT), '$.result', json('{"$state":"started"}')) AS BLOB) WHERE instr(key, ?) > 0`,
        `routine-ask:${first.id}`,
      );
      write("modules.db", "UPDATE agents_routine_ask SET state = 'wanted', taskId = NULL WHERE id = ?", first.id);
      if (!made) write("modules.db", "UPDATE tasks_meta SET deleted_at = 1 WHERE id = ?", first.taskId!);
      await m.start();
      const then = await opened(routineId);
      assert.equal(then.taskId === first.taskId, made, made ? "the item that was made is used" : "a new one is made");
      const { tasks } = await ok<{ tasks: Array<{ id: string; source?: { id: string } }> }>(N, "tasks.list", {
        scope: "all",
        assignee: { kind: "person", id: N },
        limit: 500,
      });
      assert.deepEqual(tasks.filter((t) => t.source?.id === first.id).map((t) => t.id), [then.taskId]);
      // and it still does its work
      await ok(N, "tasks.transition", { taskId: then.taskId, to: "done" });
      for (const end = Date.now() + 10_000; Date.now() < end; await new Promise((r) => setTimeout(r, 100)))
        if (m.rows<{ enabled: number }>("SELECT enabled FROM agents_routine WHERE id = ?", routineId)[0]!.enabled === 1) break;
      assert.equal(m.rows<{ enabled: number }>("SELECT enabled FROM agents_routine WHERE id = ?", routineId)[0]!.enabled, 1);
    }
  } finally {
    await m.kill();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
