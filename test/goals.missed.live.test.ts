// A goal that missed its date gets a new one and is planned again, on a real server with the real tasks: missing the date closes its main task, and nothing is planned under a closed task.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { boot, call, clock, connect, newAgent, seededDir } from "./memory-live-kit.ts";
import type { DriverEvent, EngineSession, OpenSession } from "../agent/src/turn-engine/types.ts";

const DAY = 86_400_000;
const open: OpenSession = async () =>
  ({
    warm: true,
    async *send(): AsyncGenerator<DriverEvent> {
      yield { type: "text", text: "ok" };
      yield { type: "done" };
    },
    sendToolResult() {},
    inject() {},
    async cancel() {},
    async close() {},
  }) as EngineSession;

test("goals live: a missed goal with a new date takes a new plan, also when its main task was left closed", { timeout: 120_000 }, async () => {
  const d = await boot(seededDir(), open);
  try {
    await connect(d);
    const lead = await newAgent(d, "Dex");
    let n = 0;
    const ok = async <T>(cap: string, input: Record<string, unknown>): Promise<T> => {
      const r = await call(d, cap, { idempotencyKey: `ms-${n++}`, ...input });
      assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r.data)}`);
      return r.data as T;
    };
    const { goal } = await ok<{ goal: { id: string } }>("goals.create", {
      title: "3 registrations",
      finish: { kind: "number", line: "reach 3", target: 3, unit: "registrations", source: { kind: "records", type: "contact", label: "r" } },
      deadline: clock.t + 4 * DAY,
      leadAgentId: lead.id,
      rhythm: { every: "hours", hours: 6 },
      quiet: null,
      zone: "UTC",
      budget: { turns: 60 },
    });
    const goalId = goal.id;
    const db = new DatabaseSync(d.paths.modules, { readOnly: true });
    const taskId = (db.prepare("SELECT task_id FROM goals_task WHERE goal_id = ? AND role = 'root'").get(goalId) as { task_id: string }).task_id;
    db.close();
    const main = async (): Promise<string> => (await ok<{ task: { state: string } }>("tasks.get", { taskId })).task.state;
    const tick = () => d.hooks!.runPeriodic("goals.clock");
    const plan = (key: string) =>
      ok<{ tasks: unknown[] }>("goals.plan", { goalId, children: [{ key, title: `Call ${key}`, why: "they asked", assigned: { kind: "agent", id: lead.id } }] });

    clock.t += 4 * DAY + 60_000;
    await tick();
    assert.equal((await ok<{ goal: { status: string } }>("goals.get", { goalId })).goal.status, "missed");
    assert.equal(await main(), "canceled");

    await ok("goals.extend", { goalId, deadline: clock.t + 3 * DAY });
    assert.equal(await main(), "todo", "a new date opens the main task again");
    assert.equal((await plan("one")).tasks.length, 1);

    // as a goal that got its new date before this was repaired: running, with its main task still closed
    await ok("tasks.transition", { taskId, to: "canceled" });
    const old = new DatabaseSync(d.paths.modules);
    old.exec("PRAGMA busy_timeout = 5000");
    old.prepare("UPDATE goals_task SET state = NULL WHERE task_id = ?").run(taskId);
    old.close();
    clock.t += 60_000;
    await tick();
    assert.equal(await main(), "todo", "the clock mends it");
    assert.equal((await plan("two")).tasks.length, 1);
  } finally {
    await d.stop();
  }
});
