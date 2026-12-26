// On a running Vyre: an agent asks to make another agent whose name is taken. The person is not asked for a yes that can do nothing, and a card never stays open for one.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { boot, call, connect, newAgent, seededDir, waitFor } from "./memory-live-kit.ts";
import { as, join } from "./support/people.ts";
import { chat, holds, ok, turn, type Hold } from "./support/turn-kit.ts";

process.env["VYRE_DEV_LICENSE"] = "1";

test("a taken name is told to the agent that asks, before a card where the person can see the other agent, and at the first Allow where they can not", async () => {
  const dir = seededDir();
  const d = await boot(dir);
  try {
    await connect(d);
    const mira = await newAgent(d, "Mira");
    await newAgent(d, "Newsletter");
    const owner = as(d, d.token);
    const noah = await join(d, owner, "Member", "noah", "noah");
    const hidden = await as(d, noah.token)("agents.create", { name: "Quiet", idempotencyKey: "quiet" });
    assert.equal(hidden.status, 200, JSON.stringify(hidden.data));
    const project = await ok<{ projectId: string }>(d, "projects.create", { type: "project", title: "Spring campaign" });
    await ok(d, "projects.members.set", { projectId: project.projectId, principal: mira.id, role: "lead" });
    const c = await chat(d, mira.id, "ask");
    const mate = (name: string, key: string) => turn(d, c, mira.id, "projects_teammates_create", { projectId: project.projectId, name, role: "member", idempotencyKey: key });
    const answers = async (): Promise<string[]> =>
      (await ok<{ messages: { body?: string }[] }>(d, "chat.messages.list", { threadId: c })).messages.map((m) => m.body ?? "").filter((b) => b.includes("already exists"));

    for (const [name, key] of [["Newsletter", "n1"], ["  newsLETTER ", "n2"]] as const) {
      const said = await mate(name, key);
      assert.equal(typeof said, "string", `no card for ${name}: ${JSON.stringify(said)}`);
      assert.match(said as string, /name already exists/);
    }
    const alone = await turn(d, c, mira.id, "agents_create", { name: "Newsletter", idempotencyKey: "n3" });
    assert.match(String(alone), /name already exists/, "nor for an agent of no project");
    assert.deepEqual(await holds(d), [], "nobody was asked");

    // the other agent is hidden from the person who is asked: the question does not give it away, and it closes at the first press
    const before = (await answers()).length;
    const asked = (await mate("Quiet", "q1")) as Hold;
    assert.equal(asked.capName, "projects.teammates.create", JSON.stringify(asked));
    const press = await call(d, "tasks.act", { taskId: asked.taskId, action: "approve", idempotencyKey: "yes-q1" });
    assert.notEqual(press.status, 200);
    assert.match(JSON.stringify(press.data), /name already exists.*closed/);
    assert.deepEqual(await holds(d), [], "the card is closed");
    await waitFor(async () => {
      await d.hooks?.pump?.();
      return (await answers()).length > before ? true : null;
    });

    const free = (await mate("Letters", "f1")) as Hold;
    assert.equal(free.capName, "projects.teammates.create", JSON.stringify(free));
    const yes = await call(d, "tasks.act", { taskId: free.taskId, action: "approve", idempotencyKey: "yes-f1" });
    assert.equal(yes.status, 200, JSON.stringify(yes.data));
    const { teammates } = await ok<{ teammates: { name: string }[] }>(d, "projects.teammates.list", { projectId: project.projectId });
    assert.ok(teammates.some((t) => t.name === "Letters"), "a free name is made and put in");
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
