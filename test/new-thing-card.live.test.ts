// On a running Vyre: the question an agent's new project or new task waits with says what it is in names, and what it says is what the yes makes.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { boot, call, connect, newAgent, seededDir, waitFor } from "./memory-live-kit.ts";
import { chat, ok, turn, type Hold } from "./support/turn-kit.ts";

interface Row { label: string; text: string }

test("the card of a new project and of a new task is in names, and it is what the yes makes", async () => {
  const dir = seededDir();
  const d = await boot(dir);
  try {
    await connect(d);
    const mira = await newAgent(d, "Mira");
    const zed = await newAgent(d, "Zed");
    const c = await chat(d, mira.id, "ask");
    const rowsOf = async (h: Hold): Promise<Record<string, string>> => {
      const { task } = await ok<{ task: { blocks: { data: { rows?: Row[] } }[] } }>(d, "tasks.get", { taskId: h.taskId });
      return Object.fromEntries((task.blocks[0]?.data.rows ?? []).map((r) => [r.label, r.text]));
    };
    const yes = async (h: Hold): Promise<void> => {
      const r = await call(d, "tasks.act", { taskId: h.taskId, action: "approve", idempotencyKey: `yes-${h.taskId}` });
      assert.equal(r.status, 200, JSON.stringify(r.data));
    };
    const due = Date.UTC(2031, 4, 1);
    const asked = (await turn(d, c, mira.id, "projects_create", {
      type: "project", title: "Office move", goal: "One floor", due, stages: [{ title: "Plan" }, { title: "Done" }], overviewTemplate: "tpl_hiring",
      lead: mira.id, members: [{ principal: zed.id, role: "member" }], idempotencyKey: "card-prj",
    })) as Hold;
    assert.equal(asked.capName, "projects.create", JSON.stringify(asked));
    const card = await rowsOf(asked);
    await yes(asked);
    const project = await waitFor(async () => {
      await d.hooks?.pump?.();
      return (await ok<{ projects: { projectId: string; recordId: string; title: string; channelId: string }[] }>(d, "projects.list", {})).projects.find((p) => p.title === "Office move") ?? null;
    });
    const { members } = await ok<{ members: { principal: string; role: string }[] }>(d, "projects.members.list", { projectId: project.projectId });
    const person = members.find((m) => m.role === "lead")!.principal;
    const me = (await ok<{ principal: { name: string } }>(d, "access.principals.get", { principal: { kind: "person", id: person } })).principal.name;
    assert.deepEqual(members.map((m) => m.principal).sort(), [mira.id, person].sort(), "who the yes let in");
    assert.deepEqual(card, {
      Name: "Office move",
      Goal: "One floor",
      Lead: me,
      Members: "Mira (agent)",
      "Not added yet": "Zed (agent). You can add them once it is made.",
      "Who can see it": "Everyone in the Space can open its page and files. Only members can read its chat.",
      Due: card["Due"],
      Stages: "Plan\nDone",
      "Starts with the page": "Hiring",
    });
    assert.match(card["Due"] ?? "", /^(Wed 30 Apr|Thu 1 May) 2031/);
    const page = await ok<{ audience?: string }>(d, "access.shares_of", { resource: { type: "record", id: project.recordId } });
    assert.equal(page.audience, "space", "the page is as open as the card said");
    const { channel } = await ok<{ channel: { visibility?: string } }>(d, "channels.get", { channelId: project.channelId });
    assert.equal(channel.visibility, "invite", "and the chat is for members");

    const task = (await turn(d, c, mira.id, "tasks_create", {
      title: "Call the movers", assigned: { kind: "person", id: person }, reviewer: { kind: "agent", id: zed.id }, recordId: project.recordId, effort: 30, idempotencyKey: "card-task",
    })) as Hold;
    assert.equal(task.capName, "tasks.create", JSON.stringify(task));
    assert.deepEqual(await rowsOf(task), { Task: "Call the movers", "Assigned to": me, Reviewer: "Zed (agent)", Effort: "30 minutes", About: "Office move" });
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
