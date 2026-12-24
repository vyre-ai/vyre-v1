// F77: an agent that asks to delete another agent for good is held for a person's Allow (nothing is deleted until a person allows it); on itself it is refused (unit test). A booted Team daemon, a
// scripted model that makes the agent's tool call.
import test from "node:test";
import assert from "node:assert/strict";
import { world } from "./support/agentpc-world.ts";
import { waitFor } from "./support/eco-live.ts";

test("an agent deleting another agent for good is held for a person (on itself it is refused: modules/agents/tests/erase.test.ts)", async () => {
  const w = await world();
  try {
    const other = (await w.owner.call("agents.create", { name: "Spare", role: "Spare." })).data.agent.agentId as string;
    assert.equal((await w.owner.call("agents.delete", { agentId: other })).status, 200);
    // the agent asks: the call stops at the Gate and waits for a person, so the turn does not finish; the hold is what is looked at
    const chat = await w.owner.call("chat.start", { kind: "chat", agentIds: [w.agent] });
    const threadId = chat.data.thread.threadId as string;
    await w.owner.call("threads.set_mode", { threadId, mode: "auto" });
    const steps = [{ tool: { name: "agents_delete_for_good", input: { agentId: other } } }];
    await w.owner.call("chat.post", {
      threadId,
      body: `RUN held-1 ${JSON.stringify(steps)}`,
      mentions: [{ kind: "agent", id: w.agent }],
    });
    const hold = await waitFor(async () => {
      await w.d.hooks?.pump?.();
      const list = await w.owner.call("gate.holds.list", { states: ["held"] });
      const rows = (list.data.holds ?? list.data.rows ?? []) as Array<Record<string, unknown>>;
      return rows.find((r) => JSON.stringify(r).includes("delete_for_good")) ?? null;
    }, 120_000);
    assert.ok(hold, "the call is held for a person's Allow");
    const row = (
      (await w.owner.call("agents.trash.list", {})).data.agents as Array<{ agentId: string; deleting: boolean }>
    ).find((a) => a.agentId === other);
    assert.ok(row && row.deleting === false, "nothing was deleted before a person allowed it");

    // the question says which agent, and what goes with it for good
    const taskId = String(hold["taskId"]);
    const task = (await w.owner.call("tasks.get", { taskId })).data.task as { title: string; why: string };
    assert.match(task.title, /delete Spare for good$/);
    assert.match(task.why, /^Allow deletes Spare, its memory, .*It cannot be undone\.$/);

    // nobody can turn it into a standing yes
    const chatAllow = await w.owner.call("gate.allow.set", { act: "agent_erase", agentId: w.agent });
    assert.notEqual(chatAllow.status, 200, "Always allow is not offered for this");

    // the person's Allow deletes it
    const yes = await w.owner.call("tasks.act", { taskId, action: "approve" });
    assert.equal(yes.status, 200, JSON.stringify(yes.data));
    await waitFor(async () => {
      await w.d.hooks?.pump?.();
      const rows = (await w.owner.call("agents.trash.list", {})).data.agents as Array<{ agentId: string }>;
      return rows.some((r) => r.agentId === other) ? null : true;
    }, 120_000);
    assert.notEqual((await w.owner.call("agents.get", { agentId: other })).status, 200, "the agent is gone");

    // and the log says who said yes: the release of this question, by the person, in the same trace as the deletion
    const log = (await w.owner.call("audit.list", { limit: 200 })).data as Record<string, unknown>;
    const lines = (Object.values(log).find(Array.isArray) ?? []) as Array<{
      action: string;
      actor: { kind: string; id: string };
      resource: { id: string };
      traceId: string;
    }>;
    const release = lines.find((l) => l.action === "gate.release" && l.resource.id === taskId);
    assert.deepEqual(release?.actor, { kind: "person", id: w.owner.id }, "the log names the person who said yes");
    assert.ok(
      lines.some((l) => l.action === "agents.delete_for_good" && l.traceId === release?.traceId),
      "the deletion is tied to that yes",
    );
  } finally {
    await w.close();
  }
});
