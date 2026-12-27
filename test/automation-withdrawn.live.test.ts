// @tsx
// An automation waiting for a task stops when the task is withdrawn, on a booted server.
import test from "node:test";
import assert from "node:assert/strict";
import { boot, call, connect, hostLog, seededDir, waitFor } from "./memory-live-kit.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";

type Reply = { automation: { id: string }; runId: string };
let n = 0;
const ok = async (d: Daemon, cap: string, input: Record<string, unknown>): Promise<Reply> => {
  const r = await call(d, cap, { idempotencyKey: `aw-${cap}-${++n}`, ...input });
  assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r.data)}`);
  return r.data as Reply;
};
const until = <T>(d: Daemon, read: () => Promise<T | null>): Promise<T> =>
  waitFor(
    async () => {
      await d.hooks?.pump?.();
      return read();
    },
    40_000,
    () => hostLog(d),
  );

test("withdrawing the task an automation waits for stops that run and leaves the other waiting", async () => {
  const d = await boot(seededDir());
  try {
    await connect(d);
    const automationId = (
      await ok(d, "automations.create", {
        name: "Call and wait",
        definition: {
          triggers: [{ key: "manual" }],
          nodes: [
            {
              id: "t",
              key: "create_task",
              title: "Call the lead",
              input: { title: "Call the lead", assigned: { kind: "person", id: "usr_olivia" }, wait: true },
            },
          ],
        },
      })
    ).automation.id;
    await ok(d, "automations.set_enabled", { automationId, enabled: true });
    const start = async (): Promise<{ runId: string; taskId: string }> => {
      const runId = (await ok(d, "automations.run", { automationId })).runId;
      const taskId = await until(d, async () => {
        const list = (await call(d, "tasks.list", { scope: "run", runId })).data.tasks as { id: string }[] | undefined;
        const run = (await call(d, "runs.get", { runId })).data.run as { status: string };
        return run.status === "waiting" && list?.[0] ? list[0].id : null;
      });
      return { runId, taskId };
    };
    const gone = await start();
    const other = await start();
    await ok(d, "tasks.withdraw", { taskId: gone.taskId, note: "Not needed." });
    const status = async (runId: string): Promise<string> => ((await call(d, "runs.get", { runId })).data.run as { status: string }).status;
    await until(d, async () => ((await status(gone.runId)) === "stopped" ? true : null));
    assert.equal(await status(other.runId), "waiting");
  } finally {
    await d.stop();
  }
});
