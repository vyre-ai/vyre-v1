// The budget question on a running Space: a goal's budget is too small for the next step, the owner says yes on the card, and the same request then runs.
import assert from "node:assert/strict";
import test from "node:test";
import { modelled, ok, pumped } from "./support/model-space.ts";
import type { Task } from "./support/model-space.ts";

type Turns = { turns: Array<{ turnId?: string }> };
type GoalAnswer = { goal: { goalId?: string; id?: string; budget: { spendMicros?: number } } };

test("a step the goal's budget refuses asks the owner for enough, and after Done the same request runs", () =>
  modelled(async (d, owner, lead) => {
    const made = await ok(d, owner.token, "projects.create", { type: "project", title: "Budgeted" });
    const projectId = made.project?.id ?? made.projectId ?? made.id;
    const START = 50_000;
    const { goal } = (await ok(d, owner.token, "goals.create", {
      title: "Stay in budget",
      finish: { kind: "owner", line: "Done when I say" },
      deadline: Date.now() + 4 * 86_400_000,
      leadAgentId: lead,
      projectId,
      budget: { spendMicros: START },
      start: false,
      quiet: null,
      zone: "UTC",
    })) as unknown as GoalAnswer;
    const goalId = goal.goalId ?? goal.id;
    const { threadId } = (await ok(d, owner.token, "chat.start", { kind: "chat", agentIds: [lead], scopeType: "project", scopeId: projectId })).thread;
    const say = (): Promise<unknown> => ok(d, owner.token, "chat.post", { threadId, body: "go", mentions: [{ kind: "agent", id: lead }] });
    const turns = async (state: string): Promise<number> => ((await ok(d, owner.token, "engine.turns.list", { threadId, state: [state] })) as unknown as Turns).turns.length;
    const cards = async (): Promise<Task[]> => (await ok(d, owner.token, "tasks.list", { scope: "mine" })).tasks.filter((t) => t.title === "Budget used: Stay in budget" && t.state !== "done" && t.state !== "canceled");

    await say();
    await pumped(d, "the refused step", async () => ((await turns("failed")) > 0 ? true : null));
    const [card, ...more] = await pumped(d, "the card", async () => ((await cards()).length > 0 ? await cards() : null));
    assert.ok(card);
    assert.equal(more.length, 0, "one card, not one for each refused step");

    // the owner says No, sets another budget by hand and opens the old card again: it closes by itself, since its Done would raise nothing
    const move = (taskId: string, to: string): Promise<unknown> => ok(d, owner.token, "tasks.transition", { taskId, to });
    await move(card.id, "canceled");
    await ok(d, owner.token, "goals.update", { goalId, budget: { spendMicros: START + 10_000 } });
    await move(card.id, "todo");
    await pumped(d, "the old card closing", async () => ((await cards()).length === 0 ? true : null));

    // the next refused step asks with a new card. A No to that one can be taken back: opened again, its Done raises the budget
    await say();
    const [fresh] = await pumped(d, "the new card", async () => ((await cards()).length > 0 ? await cards() : null));
    assert.ok(fresh && fresh.id !== card.id);
    await move(fresh.id, "canceled");
    await move(fresh.id, "todo");
    await move(fresh.id, "done");
    const raised = await pumped(d, "the raised budget", async () => {
      const now = ((await ok(d, owner.token, "goals.get", { goalId })) as unknown as GoalAnswer).goal.budget.spendMicros ?? 0;
      return now > START + 10_000 ? now : null;
    });
    assert.ok(raised > START * 2, `double was not enough for this step, the card offered ${raised}`);

    // nobody writes again: the answer that was waiting goes on
    await pumped(d, "the answer after the yes", async () => ((await turns("completed")) > 0 ? true : null));
    assert.equal((await cards()).length, 0, "nothing is asked again");
  }));
