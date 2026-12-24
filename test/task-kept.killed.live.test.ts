// A new task is there for its people or it is not there at all, on a real server that is killed while it makes one: a task that is on the list can be opened, changed and read back after the restart.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import type { Daemon } from "../host/src/daemon/daemon.ts";
import { boot, call, connect, seededDir, standIn } from "./memory-live-kit.ts";
import { hold } from "./support/message-kill-server.ts";

for (const [point, what, kept] of [
  ["task-half", "half written", 0],
  ["task", "saved, not announced yet", 1],
] as const)
  test(`the server is killed when a new task is ${what}: after the restart no task is listed that cannot be opened`, { timeout: 240_000 }, async (t) => {
    const dir = seededDir();
    const { child, d, gone } = await hold(dir);
    let next: Daemon | undefined;
    t.after(async () => {
      child.kill("SIGKILL");
      await next?.stop();
      fs.rmSync(dir, { recursive: true, force: true });
    });
    await connect(d);
    fs.writeFileSync(path.join(dir, "kill-at"), point);
    await call(d, "tasks.create", { title: "Order the paper", assigned: { kind: "person", id: "usr_olivia" }, idempotencyKey: "tk-lost" }).catch((e: unknown) =>
      assert.match(String(e), /fetch failed|ECONNRESET|ECONNREFUSED|socket|terminated/),
    );
    const late = setTimeout(() => child.kill("SIGTERM"), 20_000);
    assert.equal(await gone, "SIGKILL", "the server was killed at the moment this test is about");
    clearTimeout(late);
    fs.rmSync(path.join(dir, "kill-at"));

    const up = (next = await boot(dir, standIn, undefined, { now: () => Date.now() }));
    const listed = await call(up, "tasks.list", { scope: "all", limit: 50 });
    assert.equal(listed.status, 200);
    const mine = (listed.data.tasks as Array<{ id: string; title: string }>).filter((x) => x.title === "Order the paper");
    assert.equal(mine.length, kept);
    for (const { id: taskId } of mine) {
      const got = await call(up, "tasks.get", { taskId });
      assert.equal(got.status, 200, JSON.stringify(got.data));
      assert.equal((await call(up, "tasks.history", { taskId, limit: 50 })).status, 200);
      const changed = await call(up, "tasks.update", { taskId, title: "Order more paper", idempotencyKey: "tk-change" });
      assert.equal(changed.status, 200, JSON.stringify(changed.data));
    }
  });
