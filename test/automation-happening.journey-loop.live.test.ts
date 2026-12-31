// "Something happens" with a Journey in between, on a real server: the routine starts a Journey, the Journey makes a task or starts a second routine that makes one, and that task must not start the first routine again.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { onOrder, waitFor } from "./memory-live-kit.ts";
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

for (const way of ["the Journey's own task", "a second routine the Journey starts"] as const)
  test(`a routine does not come back to itself through ${way}`, { timeout: 170_000 }, async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-happen-journey-"));
    const { d, token } = await ownComputer(dir, goesOn("DONE"));
    try {
      const me = (await ok(d, token, "identity.whoami", {})).principal.id as string;
      const on = async (name: string, definition: unknown): Promise<string> => {
        const id = (await ok(d, token, "automations.create", { name, definition })).automation.id as string;
        await ok(d, token, "automations.set_enabled", { automationId: id, enabled: true });
        return id;
      };
      const makesTask = { id: "task", key: "create_task", input: { title: "Made by the second routine", assigned: { kind: "person", id: me } } };
      const second = way === "the Journey's own task" ? undefined : await on("Second", { triggers: [{ key: "journey_stage_entered", filter: {} }], nodes: [makesTask] });
      const tasks = second ? [] : [{ key: "papers", title: "Collect papers", assigned: { kind: "person", id: me }, required: true }];
      const journeyId = (
        await ok(d, token, "journeys.create", {
          name: "Intake",
          subjectType: "contact",
          stages: [
            { key: "intake", title: "Intake", order: 0, exit: { requireTasks: tasks.length > 0 }, tasks, automations: second ? [second] : [] },
            { key: "done", title: "Done", order: 1, exit: { requireTasks: false }, tasks: [], automations: [], final: true },
          ],
        })
      ).journey.id as string;
      const first = await on("First", {
        triggers: [{ key: "happening", filter: { event: "task.created" } }],
        nodes: [
          { id: "who", key: "records.create", input: { type: "contact", fields: { name: "Contact for {{ trigger.taskId }}" } } },
          { id: "go", key: "start_journey", input: { journeyId, subjectRecordId: "{{ steps.who.out.recordId }}" } },
        ],
      });
      await ok(d, token, "tasks.create", { title: "By hand", kind: "work", assigned: { kind: "person", id: me } });
      const madeAgain = async (): Promise<number> => {
        await d.hooks?.pump?.();
        return ((await ok(d, token, "tasks.list", { scope: "all" })).tasks as { title: string }[]).filter((t) => t.title !== "By hand").length;
      };
      await waitFor(async () => ((await madeAgain()) > 0 ? true : null), 60_000);
      const end = Date.now() + 6_000;
      while (Date.now() < end) {
        await madeAgain();
        await new Promise((r) => setTimeout(r, 200));
      }
      assert.equal(starts(dir, first), 1, "one task by hand, one start");
    } finally {
      await d.stop();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

test("a routine does not come back to itself through an agent that does the Journey's task", { timeout: 170_000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-happen-journey-"));
  const { d, token } = await ownComputer(dir, goesOn("DONE"));
  try {
    const agentId = (await ok(d, token, "agents.create", { name: "Ada", role: "You help." })).agent.agentId as string;
    const title = "Set the project up now";
    onOrder.set(title, `TOOL projects_create ${JSON.stringify({ type: "project", title: "By agent" })}`);
    const journeyId = (
      await ok(d, token, "journeys.create", {
        name: "Intake",
        subjectType: "contact",
        stages: [
          { key: "intake", title: "Intake", order: 0, exit: { requireTasks: true }, tasks: [{ key: "make", title, assigned: { kind: "agent", id: agentId }, required: true }], automations: [] },
          { key: "done", title: "Done", order: 1, exit: { requireTasks: false }, tasks: [], automations: [], final: true },
        ],
      })
    ).journey.id as string;
    const id = (
      await ok(d, token, "automations.create", {
        name: "First",
        definition: {
          triggers: [{ key: "happening", filter: { event: "project.created" } }],
          nodes: [
            { id: "who", key: "records.create", input: { type: "contact", fields: { name: "Contact for {{ trigger.projectId }}" } } },
            { id: "go", key: "start_journey", input: { journeyId, subjectRecordId: "{{ steps.who.out.recordId }}" } },
          ],
        },
      })
    ).automation.id as string;
    await ok(d, token, "automations.set_enabled", { automationId: id, enabled: true });
    await ok(d, token, "projects.create", { type: "project", title: "By hand" });
    const byAgent = async (): Promise<boolean> => {
      await d.hooks?.pump?.();
      return JSON.stringify(await ok(d, token, "projects.list", {})).includes("By agent");
    };
    await waitFor(async () => ((await byAgent()) ? true : null), 40_000);
    const end = Date.now() + 6_000;
    while (Date.now() < end) {
      await byAgent();
      await new Promise((r) => setTimeout(r, 200));
    }
    assert.equal(starts(dir, id), 1, "one project by hand, one start");
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
