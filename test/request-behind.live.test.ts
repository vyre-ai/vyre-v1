// An agent makes somebody's request wait on other work: a person is asked, and a yes makes it so. Hiding it under a new blocking task is refused with nobody asked.
import test from "node:test";
import assert from "node:assert/strict";
import { boot, clock, connect, newAgent, seededDir } from "./memory-live-kit.ts";
import { chat, holds, ok, turn } from "./support/turn-kit.ts";

type Row = { task: { id: string; dependsOn: string[]; blocked: boolean } };

test("a question about a request is only asked when the yes works", { timeout: 600_000 }, async () => {
  const d = await boot(seededDir());
  try {
    await connect(d);
    const bot = await newAgent(d, "Worker");
    const mine = { kind: "agent", id: bot.id };
    let n = 0;
    const made = async (over: object): Promise<string> => (await ok<Row>(d, "tasks.create", { title: `Piece ${++n}`, ...over })).task.id;
    const project = await ok<{ projectId: string; recordId: string }>(d, "projects.create", { title: "Shed", type: "project" });
    for (const mode of ["ask", "auto", "never"]) {
      const request = await made({ kind: "answer", assigned: { kind: "person", id: "usr_olivia" } });
      const work = await made({ kind: "work", assigned: mine });
      const loose = await made({ kind: "unblock", assigned: mine });
      clock.t += 1000; // the kit's clock stands still, and a task made in the same moment as the turn counts as changed during it
      const thread = await chat(d, bot.id, mode);
      const does = (tool: string, input: object) => turn(d, thread, bot.id, tool, { idempotencyKey: `rb-${++n}`, ...input });
      const refused = async (what: string, r: Awaited<ReturnType<typeof does>>): Promise<void> => {
        assert.ok(typeof r === "string", `${mode}, ${what}: a person was asked`);
        assert.match(r, /waits for somebody else to decide/, `${mode}, ${what}`);
        assert.equal((await holds(d)).length, 0, `${mode}, ${what}: nothing is left open`);
      };
      await refused("new", await does("tasks_create", { title: "Wait", kind: "unblock", assigned: mine, parentTaskId: request }));
      await refused("moved", await does("tasks_update", { taskId: loose, parentTaskId: request }));

      const inProject = { recordId: project.recordId };
      const [first, then] = [await made({ kind: "work", assigned: mine, ...inProject }), await made({ kind: "answer", assigned: { kind: "person", id: "usr_noah" }, ...inProject })];
      clock.t += 1000;
      await refused("linked in a project", await does("projects_link_tasks", { projectId: project.projectId, fromTaskId: first, toTaskId: then }));

      const asked = await does("tasks_dependencies_add", { taskId: request, dependsOnId: work });
      if (mode === "never") {
        assert.ok(typeof asked === "string" && !asked.startsWith("TOOL RESULT ok"), "Never ask asks nobody and does not do it");
      } else {
        assert.ok(typeof asked !== "string", `${mode}: a person is asked`);
        const question = (await ok<{ task: { title: string } }>(d, "tasks.get", { taskId: asked.taskId })).task.title;
        assert.match(question, /which waits for Olivia/, `${mode}: the question says whose request it is`);
        const own = await does("tasks_dependencies_add", { taskId: asked.taskId, dependsOnId: work });
        assert.ok(typeof own === "string" && /waits for a person's answer/.test(own), `${mode}: its own open question is not changed: ${JSON.stringify(own)}`);
        await ok(d, "tasks.act", { taskId: asked.taskId, action: "approve" });
        assert.equal((await holds(d)).length, 0, `${mode}: the question is closed`);
      }
      assert.equal((await ok<Row>(d, "tasks.get", { taskId: request })).task.dependsOn.includes(work), mode !== "never", mode);
    }
  } finally {
    await d.stop();
  }
});
