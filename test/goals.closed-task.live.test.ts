// A goal that a person ends leaves no open main task behind, on a real server with the real tasks: the main task belongs to the lead, and the person may not close it.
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

test("goals live: ending a goal closes its main task, whatever state that task is in", { timeout: 120_000 }, async () => {
  const d = await boot(seededDir(), open);
  try {
    await connect(d);
    const lead = await newAgent(d, "Dex");
    let n = 0;
    const ok = async <T>(cap: string, input: Record<string, unknown>): Promise<T> => {
      const r = await call(d, cap, { idempotencyKey: `ct-${n++}`, ...input });
      assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r.data)}`);
      return r.data as T;
    };
    const make = async (title: string): Promise<{ goalId: string; taskId: string; owner: string }> => {
      const { goal } = await ok<{ goal: { id: string; owner: string } }>("goals.create", {
        title,
        finish: { kind: "number", line: "reach 3", target: 3, unit: "registrations", source: { kind: "records", type: "contact", label: "r" } },
        deadline: clock.t + 4 * DAY,
        leadAgentId: lead.id,
        rhythm: { every: "hours", hours: 6 },
        quiet: null,
        zone: "UTC",
        budget: { turns: 60 },
      });
      const db = new DatabaseSync(d.paths.modules, { readOnly: true });
      const row = db.prepare("SELECT task_id FROM goals_task WHERE goal_id = ? AND role = \x27root\x27").get(goal.id) as { task_id: string };
      db.close();
      return { goalId: goal.id, taskId: row.task_id, owner: goal.owner };
    };
    const main = async (taskId: string): Promise<string> => (await ok<{ task: { state: string } }>("tasks.get", { taskId })).task.state;
    const settled = async (taskId: string): Promise<string> => {
      for (let i = 0; i < 100; i++) {
        const s = await main(taskId);
        if (s === "done" || s === "canceled") return s;
        await new Promise((r) => setTimeout(r, 50));
      }
      return main(taskId);
    };

    for (const [cap, want] of [["goals.finish", "done"], ["goals.stop", "canceled"]] as const)
      for (const reviewed of [false, true]) {
        const { goalId, taskId, owner } = await make(`${cap} ${reviewed}`);
        if (reviewed) await ok("tasks.assign", { taskId, slot: "reviewer", to: { kind: "person", id: owner } });
        await ok(cap, { goalId });
        assert.equal(await settled(taskId), want, `${cap}, ${reviewed ? "with" : "without"} a reviewer`);
      }
  } finally {
    await d.stop();
  }
});
