// A job the person wrote themselves carries their word into the chat, on a booted daemon shaped like the desktop app's own: when its time comes the agent it speaks to works on their computer and asks nothing.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { clock, hostLog, waitFor } from "./memory-live-kit.ts";
import { goesOn, ok, ownComputer } from "./support/own-computer.ts";

const run = (command: string, key: string): string => `TOOL terminal_run ${JSON.stringify({ command, idempotencyKey: key })}`;

test("a job on a timer that the person wrote lets the agent work on their computer", { timeout: 170_000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-job-word-"));
  const { d, token } = await ownComputer(dir, goesOn(run("echo again", "again")));
  try {
    const agentId = (await ok(d, token, "agents.create", { name: "Ada", role: "You help." })).agent.agentId as string;
    await ok(d, token, "agents.set_chief", { agentId: agentId }); // only the person's own Assistant works on their computer
    const threadId = (await ok(d, token, "chat.start", { kind: "chat", agentIds: [agentId] })).thread.threadId as string;
    await ok(d, token, "threads.set_mode", { threadId, mode: "auto" });
    const id = (
      await ok(d, token, "automations.create", {
        name: "Tidy",
        definition: {
          triggers: [{ key: "schedule", config: { cron: "0 * * * *", timezone: "UTC", missed: "skip" } }],
          nodes: [{ id: "say", key: "post_message", input: { threadId, text: run("echo by-timer", "by-timer") } }],
        },
      })
    ).automation.id as string;
    await ok(d, token, "automations.set_enabled", { automationId: id, enabled: true });
    clock.t += 3_600_000 - (clock.t % 3_600_000) + 5_000;
    const all = async (): Promise<string[]> => {
      await d.hooks?.pump?.();
      return ((await ok(d, token, "chat.messages.list", { threadId })).messages as { body?: string }[]).map((m) => m.body ?? "");
    };
    const said = await waitFor(
      async () => (await all()).find((b) => b.startsWith("TOOL RESULT")) ?? null,
      60_000,
      () => hostLog(d).slice(-4000),
    );
    assert.match(said, /TOOL RESULT ok[\s\S]*by-timer/);
    for (const t of (await ok(d, token, "terminal.list", { section: "personal" })).terminals as { terminalId: string }[]) await ok(d, token, "terminal.close", { terminalId: t.terminalId });
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
