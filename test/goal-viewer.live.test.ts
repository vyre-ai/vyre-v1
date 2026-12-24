// A person who can only view a goal is refused speaking in the goal's own chat, so no turn starts there that the project pays for (b3 X-1, point 3). The other way in, an Ask pane about the goal, is open to anyone who can see it; the budget door refuses a view-only person's step there.
import test from "node:test";
import assert from "node:assert/strict";
import { call, connect, newAgent } from "./memory-live-kit.ts";
import { ok, world } from "./vault-turn-asker-kit.ts";

const asAdam = async (d: { url: string }, cap: string, input: Record<string, unknown>) => {
  const r = await fetch(`${d.url}/v1/${cap.replaceAll(".", "/")}`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer usr_adam" },
    body: JSON.stringify({ idempotencyKey: `viewer-${cap}-${Math.random()}`, ...input }),
  });
  return { status: r.status, body: (await r.json()) as { data?: any; error?: { code?: string; message?: string } } }; // eslint-disable-line @typescript-eslint/no-explicit-any // standard-ok: the wire answer of a booted daemon, read field by field in the tests
};

test("a person who can only view a goal is refused posting in the goal's chat, and no turn starts there", async () => {
  const w = await world();
  try {
    const agent = await newAgent(w.d, "Mira");
    const project = await ok(w.d, "projects.create", { type: "project", title: "Budgeted" });
    const projectId = String(project.project?.id ?? project.projectId ?? project.id);
    const made = await ok(w.d, "goals.create", {
      title: "Stay in budget",
      finish: { kind: "owner", line: "The owner says it is done" },
      deadline: Date.now() + 4 * 86_400_000,
      leadAgentId: agent.id,
      projectId,
      budget: { spendMicros: 50_000 },
      quiet: null,
      zone: "UTC",
      start: false,
    });
    const goalId = made.goal.id as string;
    const threadId = made.goal.threadId as string;
    // a project Guest sees the project and so its goals, and has no more than that
    await ok(w.d, "projects.members.set", { projectId, principal: "usr_adam", role: "guest" });
    const seen = await asAdam(w.d, "goals.get", { goalId });
    assert.equal(seen.status, 200, `the viewer can read the goal: ${JSON.stringify(seen.body)}`);
    // the goal's own chat wakes its lead as soon as the goal exists: let that turn end before counting, so it cannot land between the two counts
    const quiet = async (): Promise<boolean> => ((await call(w.d, "engine.turns.list", { state: ["running", "queued"] })).data.turns ?? []).length === 0;
    for (let round = 0; round < 2; round++) {
      for (let i = 0; i < 150 && !(await quiet()); i++) {
        await w.d.hooks?.pump?.();
        await new Promise<void>((r) => setTimeout(r, 200));
      }
      await new Promise<void>((r) => setTimeout(r, 1_000));
    }
    const before = ((await call(w.d, "engine.turns.list", { threadId })).data.turns as unknown[]).length;
    const posted = await asAdam(w.d, "chat.post", { threadId, body: "do more work", mentions: [{ kind: "agent", id: agent.id }] });
    assert.notEqual(posted.status, 200, `a view-only person is refused speaking in the goal's chat: ${JSON.stringify(posted.body)}`);
    // an Ask pane about the goal is open to anyone who can see it (a person asking their own questions); a turn there is a step of the goal's project, and the budget door refuses it for a person who may only view the project (host/tests/step-budget-port.test.ts)
    for (let i = 0; i < 5; i++) await w.d.hooks?.pump?.();
    const after = ((await call(w.d, "engine.turns.list", { threadId })).data.turns as unknown[]).length;
    assert.equal(after, before, "no turn started in the goal's chat");
  } finally {
    await w.stop();
  }
});
