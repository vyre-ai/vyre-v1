// "Something happens" with an agent in between, on a real server: the routine writes to an agent, the agent makes a new project, and that project must not start the routine again.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { waitFor } from "./memory-live-kit.ts";
import { goesOn, ok, ownComputer } from "./support/own-computer.ts";

/** How often it really started, as the server keeps it. */
function starts(dir: string, automationId: string): number {
  const db = new DatabaseSync(path.join(dir, "modules.db"), { readOnly: true });
  try {
    return Number((db.prepare("SELECT count(*) AS n FROM automations_runs WHERE automation_id = ?").get(automationId) as { n: number }).n);
  } finally {
    db.close();
  }
}

test("a routine that lets an agent make a project does not start again from that project", { timeout: 170_000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-happen-loop-"));
  const { d, token } = await ownComputer(dir, goesOn("DONE"));
  try {
    const agentId = (await ok(d, token, "agents.create", { name: "Ada", role: "You help." })).agent.agentId as string;
    const threadId = (await ok(d, token, "chat.start", { kind: "chat", agentIds: [agentId] })).thread.threadId as string;
    await ok(d, token, "threads.set_mode", { threadId, mode: "auto" });
    const text = `TOOL projects_create ${JSON.stringify({ type: "project", title: "By agent {{ trigger.projectId }}" })}`;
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
    assert.match(said, /TOOL RESULT ok/, "the agent really made a project: " + said.slice(0, 400));
    const end = Date.now() + 6_000;
    while (Date.now() < end) {
      await bodies();
      await new Promise((r) => setTimeout(r, 200));
    }
    assert.equal(starts(dir, id), 1, "one project by hand, one start; what comes after a start can wait for a yes, so messages are not counted");
    // the same agent, asked by the person in a chat of its own: that is news like any other
    const other = (await ok(d, token, "chat.start", { kind: "chat", agentIds: [agentId] })).thread.threadId as string;
    await ok(d, token, "threads.set_mode", { threadId: other, mode: "auto" });
    await ok(d, token, "chat.post", { threadId: other, body: `TOOL projects_create ${JSON.stringify({ type: "project", title: "Asked for" })}` });
    await waitFor(async () => {
      await d.hooks?.pump?.();
      return starts(dir, id) === 2 ? true : null;
    }, 60_000);
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
