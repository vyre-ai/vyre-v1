// "Something happens" with an agent's own timer in between, on a real server (guard, 31 Dec): the routine writes to an agent, the agent saves a timer or runs one now, and each time that timer goes off it
// makes a project. None of those may start the routine again: before this, one project made by hand started it once more every time the timer went off, for ever.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { clock, waitFor } from "./memory-live-kit.ts";
import { goesOn, ok, ownComputer } from "./support/own-computer.ts";

const MAKE = `TOOL projects_create ${JSON.stringify({ type: "project", title: "From the timer" })}`;

type Said = (agentId: string, save: (more: Record<string, unknown>) => Promise<string>) => Promise<string>;
async function loop(times: number, say: Said): Promise<void> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-timer-loop-"));
  const { d, token } = await ownComputer(dir, goesOn("DONE"));
  const count = (sql: string, ...v: string[]): number => {
    const db = new DatabaseSync(path.join(dir, "modules.db"), { readOnly: true });
    try {
      return Number((db.prepare(sql).get(...v) as { n: number }).n);
    } finally {
      db.close();
    }
  };
  try {
    const agentId = (await ok(d, token, "agents.create", { name: "Ada", role: "You help." })).agent.agentId as string;
    const threadId = (await ok(d, token, "chat.start", { kind: "chat", agentIds: [agentId] })).thread.threadId as string;
    await ok(d, token, "threads.set_mode", { threadId, mode: "auto" });
    const text = await say(agentId, async (more) => (await ok(d, token, "agents.routine.save", { agentId, title: "Hers", tz: "UTC", prompt: MAKE, ...more })).routine.routineId as string);
    const id = (
      await ok(d, token, "automations.create", {
        name: "Follow",
        definition: { triggers: [{ key: "happening", filter: { event: "project.created" } }], nodes: [{ id: "say", key: "post_message", input: { threadId, text } }] },
      })
    ).automation.id as string;
    await ok(d, token, "automations.set_enabled", { automationId: id, enabled: true });
    await ok(d, token, "projects.create", { type: "project", title: "By hand" });
    const bodies = async (): Promise<string[]> => {
      await d.hooks?.pump?.();
      return ((await ok(d, token, "chat.messages.list", { threadId })).messages as { body?: string }[]).map((m) => m.body ?? "");
    };
    const said = await waitFor(async () => (await bodies()).find((b) => b.startsWith("TOOL RESULT")) ?? null, 60_000);
    assert.match(said, /TOOL RESULT ok/, "the agent really did it: " + said.slice(0, 400));
    const fromTimer = (): number => (count("SELECT count(*) AS n FROM sqlite_master WHERE name = 'engine_routine_runs'") ? count("SELECT count(*) AS n FROM engine_routine_runs") : 0); // the first run makes the table
    for (let i = 1; i <= times; i++) {
      if (times > 1) clock.t += 300_000 - (clock.t % 300_000) + 5_000;
      await waitFor(async () => (await bodies(), fromTimer() >= i ? true : null), 30_000);
      const end = Date.now() + 7_000;
      while (Date.now() < end) {
        await bodies();
        await new Promise((r) => setTimeout(r, 300));
      }
    }
    const made = ((await ok(d, token, "projects.list", {})).projects as { title?: string }[]).filter((p) => p.title === "From the timer").length;
    assert.ok(made >= times, `the timer really made projects: ${made}`);
    assert.equal(count("SELECT count(*) AS n FROM automations_runs WHERE automation_id = ?", id), 1, "one project by hand, one start");
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test("a routine does not start again each time a timer its agent saved goes off", { timeout: 170_000 }, () =>
  loop(3, async (agentId) => `TOOL agents_routine_save ${JSON.stringify({ agentId, title: "Later", cron: "*/5 * * * *", tz: "UTC", prompt: MAKE, idempotencyKey: "timer-1" })}`));

test("nor when its agent runs a person's timer now", { timeout: 170_000 }, () =>
  loop(1, async (agentId, save) => {
    const routineId = await save({ cron: "0 0 1 1 *" });
    return `TOOL agents_routine_run_now {"agentId":"${agentId}","routineId":"${routineId}","idempotencyKey":"now-{{ trigger.projectId }}"}`;
  }));
