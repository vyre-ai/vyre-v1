// The agent of somebody who left, on a real server that is killed right after a step of it is saved and before anyone is told: after the restart everybody hears of it, once.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Daemon } from "../host/src/daemon/daemon.ts";
import { boot, connect, hostLog, seededDir, standIn, waitFor } from "./memory-live-kit.ts";
import { api, join, ok } from "./member-key-kit.ts";
import { hold } from "./support/message-kill-server.ts";

type Row = Record<string, unknown>;
const read = (dir: string, file: string, sql: string, ...args: string[]): Row[] => {
  const db = new DatabaseSync(path.join(dir, file), { readOnly: true });
  try {
    return db.prepare(sql).all(...args) as Row[];
  } finally {
    db.close();
  }
};
/** How often each of these was announced about the agent. */
const told = (dir: string, agentId: string, ...names: string[]): Record<string, number> =>
  Object.fromEntries(names.map((n) => [n, read(dir, "events.db", "SELECT * FROM events").filter((e) => { const s = JSON.stringify(e); return s.includes(n) && s.includes(agentId); }).length]));

for (const [point, what, names] of [
  ["agent-rests", "it is paused", ["agent.paused"]],
  ["agent-moved", "the next person has it", ["agent.owner_changed", "agent.resumed"]],
] as const)
  test(`the server is killed when ${what} and nobody was told yet: after the restart it is announced once`, { timeout: 240_000 }, async (t) => {
    const dir = seededDir();
    const { child, d, gone } = await hold(dir);
    let next: Daemon | undefined;
    t.after(async () => {
      child.kill("SIGKILL");
      await next?.stop();
      fs.rmSync(dir, { recursive: true, force: true });
    });
    await connect(d);
    const dana = await join(d, "dana");
    const eli = await join(d, "eli");
    const agentId = (await ok(d, dana.token, "agents.create", { name: "Diary", sharing: "me" })).agent.agentId as string;
    await ok(d, dana.token, "access.share", { resource: { type: "agent", id: agentId }, subject: { kind: "person", id: eli.personId }, level: "use" });
    const row = () => {
      const a = read(dir, "modules.db", "SELECT ownerId, paused FROM agents_agent WHERE id = ?", agentId)[0]!;
      return { owner: a["ownerId"], paused: a["paused"] };
    };
    const item = (on: Daemon, token: string, title: string): Promise<string> =>
      waitFor(
        async () => {
          await on.hooks?.pump?.();
          const { tasks } = await ok(on, token, "tasks.list", { scope: "all" });
          return (tasks as { id: string; title: string; state: string }[]).find((x) => x.title === title && !["done", "canceled"].includes(x.state))?.id ?? null;
        },
        30_000,
        () => `${title}: not asked\n${hostLog(on)}`,
      ) as Promise<string>;
    const cut = (e: unknown) => assert.match(String(e), /fetch failed|ECONNRESET|ECONNREFUSED|socket|terminated/);
    const killAt = () => fs.writeFileSync(path.join(dir, "kill-at"), point);

    if (point === "agent-rests") killAt();
    await ok(d, dana.token, "spaces.leave", { confirm: true }).catch(cut);
    if (point === "agent-moved") {
      const q = await item(d, d.token, "Who takes over Diary?");
      await ok(d, d.token, "tasks.act", { taskId: q, action: "answer", answer: { keys: [eli.personId] } });
      const offer = await item(d, eli.token, "Take over Diary?");
      killAt();
      await api(d, eli.token, "tasks.act", { taskId: offer, action: "resolved" }).catch(cut);
    }
    const late = setTimeout(() => child.kill("SIGTERM"), 30_000);
    assert.equal(await gone, "SIGKILL", "the server was killed at the moment this test is about");
    clearTimeout(late);
    fs.rmSync(path.join(dir, "kill-at"));
    const saved = point === "agent-rests" ? { owner: dana.personId, paused: 1 } : { owner: eli.personId, paused: 0 };
    assert.deepEqual(row(), saved, "the step itself is saved");
    assert.deepEqual(told(dir, agentId, ...names), Object.fromEntries(names.map((n) => [n, 0])), "and nobody was told");

    const once = Object.fromEntries(names.map((n) => [n, 1]));
    for (const start of ["the restart", "one more restart"]) {
      await next?.stop();
      const up = (next = await boot(dir, standIn, undefined, { now: () => Date.now() }));
      for (let i = 0; i < 6; i++) await up.hooks?.pump?.();
      assert.deepEqual(told(dir, agentId, ...names), once, `after ${start}`);
      assert.deepEqual(row(), saved);
      if (point === "agent-rests") await item(up, up.token, "Who takes over Diary?");
    }
  });
