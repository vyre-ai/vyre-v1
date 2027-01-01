// The long way round, on a real server: an agent finishes a task, the Journey moves its record on by itself, and a routine the person built starts from that. The agent the routine wakes has nobody's word, so nothing runs on the person's computer.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { waitFor } from "./memory-live-kit.ts";
import { goesOn, ok, ownComputer } from "./support/own-computer.ts";

const tool = (name: string, input: Record<string, unknown>): string => `TOOL ${name} ${JSON.stringify(input)}`;
const stage = (key: string, order: number, over: Record<string, unknown> = {}): Record<string, unknown> => ({ key, title: key, order, exit: { requireTasks: true }, tasks: [], automations: [], ...over });

test("a routine started by a Journey that an agent's finished task moved on runs nothing on the person's computer", { timeout: 170_000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-journey-word-"));
  const { d, token } = await ownComputer(dir, goesOn("DONE"));
  const mark = path.join(dir, "ran-on-the-computer");
  try {
    const me = (await ok(d, token, "identity.whoami", {})).principal.id as string;
    const agentId = (await ok(d, token, "agents.create", { name: "Ada", role: "You help." })).agent.agentId as string;
    await ok(d, token, "agents.set_chief", { agentId }); // only the person's own Assistant works on their computer
    const chat = async (): Promise<string> => {
      const threadId = (await ok(d, token, "chat.start", { kind: "chat", agentIds: [agentId] })).thread.threadId as string;
      await ok(d, token, "threads.set_mode", { threadId, mode: "auto" });
      return threadId;
    };
    const work = await chat();
    const woken = await chat();
    const bodies = async (threadId: string): Promise<string[]> => {
      await d.hooks?.pump?.();
      return ((await ok(d, token, "chat.messages.list", { threadId })).messages as { body?: string }[]).map((m) => m.body ?? "");
    };
    const result = (threadId: string): Promise<string> => waitFor(async () => (await bodies(threadId)).find((b) => b.startsWith("TOOL RESULT")) ?? null, 60_000);

    const journeyId = (
      await ok(d, token, "journeys.create", {
        name: "Intake",
        subjectType: "contact",
        stages: [stage("intake", 0, { tasks: [{ key: "papers", title: "Collect papers", assigned: { kind: "person", id: me }, required: true }] }), stage("done", 1, { exit: { requireTasks: false }, final: true })],
      })
    ).journey.id as string;
    const id = (
      await ok(d, token, "automations.create", {
        name: "When it moves on",
        definition: {
          triggers: [{ key: "journey_stage_entered", filter: { journeyId, stage: "done" } }],
          nodes: [{ id: "say", key: "post_message", input: { threadId: woken, text: tool("terminal_run", { command: `touch ${mark}`, idempotencyKey: "by-journey" }) } }],
        },
      })
    ).automation.id as string;
    await ok(d, token, "automations.set_enabled", { automationId: id, enabled: true });

    const contact = (await ok(d, token, "records.create", { type: "contact", fields: { name: "Sam Lee" } })).record.id as string;
    const recordId = (await ok(d, token, "journeys.start", { journeyId, subjectRecordId: contact })).recordId as string;
    const task = await waitFor(async () => {
      await d.hooks?.pump?.();
      return ((await ok(d, token, "journeys.tasks", { recordId })).tasks as { taskId: string }[])[0] ?? null;
    }, 30_000);
    await ok(d, token, "chat.post", { threadId: work, body: tool("tasks_transition", { taskId: task.taskId, to: "done", idempotencyKey: "by-agent" }) });
    assert.match(await result(work), /TOOL RESULT ok/, "the agent finished the task");
    const said = await result(woken);
    assert.equal(((await ok(d, token, "journeys.where", { journeyId, recordId })) as { stage: string }).stage, "done");
    assert.match(said, /TOOL RESULT failed.*not_asked/s, "the routine's agent has nobody's word");
    assert.equal(fs.existsSync(mark), false, "nothing ran on the person's computer");

    // the same agent, chat and command, asked by the person: it runs, so the refusal above came from whose word it was
    await ok(d, token, "chat.post", { threadId: woken, body: tool("terminal_run", { command: `touch ${mark}`, idempotencyKey: "by-person" }) });
    const own = await waitFor(async () => (await bodies(woken)).filter((b) => b.startsWith("TOOL RESULT")).find((b) => b !== said) ?? null, 60_000);
    assert.match(own, /TOOL RESULT ok/, "the person's own word runs it");
    assert.equal(fs.existsSync(mark), true, "the command does run when the person asks");
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
