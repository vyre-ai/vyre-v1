// On a running Vyre: an agent makes a project for a person and asks to add two other agents. The person made it and may add them by hand, so Allow adds them, with the role on the card.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { boot, call, clock, connect, newAgent, seededDir, waitFor } from "./memory-live-kit.ts";
import { chat, holds, ok, turn, type Hold } from "./support/turn-kit.ts";

test("Allow on adding an agent to a project the agent made for this person adds it", async (t) => {
  const dir = seededDir();
  const d = await boot(dir);
  try {
    await connect(d);
    // the Assistant: an ordinary agent may not add anybody to a project, with or without a yes
    const { agent } = await ok<{ agent: { agentId: string } }>(d, "agents.create", { name: "Mila", sharing: "me" });
    const mila = { id: agent.agentId };
    await ok(d, "agents.set_chief", { agentId: mila.id });
    const vera = await newAgent(d, "Vera");
    const otto = await newAgent(d, "Otto");
    const yes = async (said: unknown, cap: string, key: string, reads?: Record<string, string>): Promise<void> => {
      const hold = (typeof said === "string" ? (await holds(d))[0] : said) as Hold | undefined;
      assert.equal(hold?.capName, cap, JSON.stringify(said));
      if (reads) {
        const { task } = await ok<{ task: { blocks: { data: { rows?: { label: string; text: string }[] } }[] } }>(d, "tasks.get", { taskId: hold!.taskId });
        assert.deepEqual(Object.fromEntries((task.blocks[0]!.data.rows ?? []).map((x) => [x.label, x.text])), reads, "the card says it in names");
      }
      const done = await call(d, "tasks.act", { taskId: hold!.taskId, action: "approve", idempotencyKey: key });
      assert.equal(done.status, 200, JSON.stringify(done.data));
      await d.hooks?.pump?.();
    };
    for (const mode of ["ask", "auto"])
      await t.test(mode, async () => {
        clock.t += 1000;
        const c = await chat(d, mila.id, mode);
        const title = `Open house ${mode}`;
        const said = await turn(d, c, mila.id, "projects_create", { type: "project", title, idempotencyKey: title });
        if (mode === "ask") await yes(said, "projects.create", `make-${mode}`);
        const made = await waitFor(async () => (await ok<{ projects: { projectId: string; title: string }[] }>(d, "projects.list", {})).projects.find((p) => p.title === title) ?? null);
        for (const [who, role] of [[otto, "member"], [vera, "lead"]] as const) {
          const asked = await turn(d, c, mila.id, "projects_members_set", { projectId: made.projectId, principal: who.id, role, idempotencyKey: `${title}-${who.id}` });
          await yes(asked, "projects.members.set", `add-${mode}-${role}`, { Who: `${who === otto ? "Otto" : "Vera"} (agent)`, Project: title, Role: role === "lead" ? "Lead" : "Member" });
          const { members } = await ok<{ members: { principal: string; role: string }[] }>(d, "projects.members.list", { projectId: made.projectId });
          assert.equal(members.find((m) => m.principal === who.id)?.role, role, `${role} after Allow`);
        }
      });
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
