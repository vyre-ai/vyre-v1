// An agent looks a colleague up and gives them a task by the short name it reads there, on a real server. What it read in that chat still counts: words the colleague may not open keep the task from being made.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { company, key, tool } from "./closed-words-kit.ts";
import type { Company } from "./closed-words-kit.ts";

process.env["VYRE_DEV_LICENSE"] = "1"; // a project needs a licensed Space; a development build takes this
let c: Company;
before(async () => void (c = await company()), { timeout: 300_000 });
after(() => c?.stop());

for (const open of [true, false])
  test(`Noah ${open ? "gets the task when he may open what the agent read" : "does not get it when he may not"}`, { timeout: 100_000 }, async () => {
    const p = (await c.olivia("projects.create", { type: "project", title: `Office ${open}` })) as { projectId: string; recordId: string };
    await c.olivia("access.audience_set", { resource: { type: "record", id: p.recordId }, audience: open ? "space" : "added" });
    await c.olivia("projects.members.set", { projectId: p.projectId, principal: c.agent, role: "lead" });
    const source = (await c.olivia("tasks.create", { title: "Parking", recordId: p.recordId, assigned: { kind: "person", id: "usr_olivia" } })).task.id as string;
    await c.pump();

    const chat = await c.chat();
    const looked = await c.turn(chat, tool("people_status", {}));
    const short = /noah-[a-z0-9_]+/.exec(looked)?.[0];
    assert.ok(short, looked);
    const title = `Book parking ${open}`;
    const said = await c.turn(chat, tool("tasks_get", { taskId: source }), tool("tasks_create", { title, assigned: { kind: "person", id: short }, ...key() }));
    const id = new RegExp(`"id":"(tsk_[a-z0-9]+)","kind":"work","title":"${title}`).exec(said)?.[1];
    if (open) {
      assert.ok(id, said);
      const { task } = await c.as("usr_noah", "tasks.get", { taskId: id });
      assert.deepEqual(task.assigned, { kind: "person", id: "usr_noah" });
    } else {
      assert.equal(id, undefined, said);
      assert.match(said, /not open to everyone this task is for/);
    }
  });
