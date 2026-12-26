// The Plan of a goal on a running Space: what Start allows is said before Start, what is allowed is said after it, and a new money budget keeps the limit on turns.
import assert from "node:assert/strict";
import test from "node:test";
import { modelled, ok } from "./support/model-space.ts";
import { createLiveProvider } from "../ui/src/v2/provider/index.ts";
import type { LiveClient } from "../ui/src/v2/provider/types.ts";
import { createTestClock } from "../ui/src/v2/clock.ts";
import { createMaps } from "../ui/src/v2/goal/live.ts";
import type { GoalSnap } from "../ui/src/v2/goal/queries.ts";
import { goalPane, newUi } from "../ui/src/v2/goal/view.ts";

const LABEL = "Send email from the Lab template";

test("the plan of a real goal tells what goes without asking, before and after Start, and a new budget keeps the turn limit", () =>
  modelled(async (d, owner, lead) => {
    const project = await ok(d, owner.token, "projects.create", { type: "project", title: "Lab" });
    const made = await ok(d, owner.token, "goals.create", {
      title: "Fill the Lab",
      finish: { kind: "owner", line: "Done when I say" },
      deadline: Date.now() + 4 * 86_400_000,
      leadAgentId: lead,
      projectId: project.project?.id ?? project.projectId ?? project.id,
      budget: { spendMicros: 5_000_000, turns: 40 },
      permissions: [{ act: "send", target: "mail.send", label: LABEL }],
      start: false,
      quiet: null,
      zone: "UTC",
    });
    const { goal } = made as unknown as { goal: { goalId?: string; id?: string } };
    const id = (goal.goalId ?? goal.id)!;
    const call = (cap: string, input: unknown): Promise<unknown> => ok(d, owner.token, cap, input as Record<string, unknown>);
    const data = createLiveProvider({ call } as unknown as LiveClient, createMaps(), createTestClock(Date.now()));
    const plan = async (): Promise<string> => {
      const snap = (await data.get("goal.snap", { id })) as GoalSnap;
      const html = goalPane({ snap, pieces: [], notes: {}, board: { facts: [], decisions: [], questions: [] }, act: null, me: owner.id, people: {} } as never, { ...newUi(), tab: "plan", open: { "p:approvals": true } });
      return html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    };

    assert.match(await plan(), new RegExp(`Start also allows this without asking: Send an email, to anyone, noted as (?:"|&quot;|&#34;)${LABEL}`));

    await data.act("goal.budget", { id, value: 9 });
    const now = (await call("goals.get", { goalId: id })) as { goal: { budget: unknown } };
    assert.deepEqual(now.goal.budget, { spendMicros: 9_000_000, turns: 40 });

    await data.act("goal.go", { id });
    const after = await plan();
    assert.match(after, new RegExp(`Allowed without asking Send an email, to anyone, noted as (?:"|&quot;|&#34;)${LABEL}`));
    assert.doesNotMatch(after, /Start also allows|Asks first|Always held/);
  }));
