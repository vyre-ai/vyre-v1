// First-run walk, snags 5 to 7: the Goals list is a page with New goal on it, a goal's title shows once, and a plan that cannot start for want of an AI account says so with a way to add one.
import test from "node:test";
import assert from "node:assert/strict";
import { createRoot } from "test-renderer";
import { find, flush, installDom, mount, press, textOf } from "../../../../../../ui/src/testing/dom.ts";
import type { ConversationData } from "../conversation/data.tsx";
import { ConnectCtx } from "../../../shell/connect/context.ts";
import { GoalPage } from "./GoalPage.tsx";
import { GoalsPage } from "./GoalsPage.tsx";
import { createSample } from "../conversation/sample.ts";
import { goalsCall, sampleGoals } from "./sample.ts";

const NOW = Date.UTC(2026, 10, 3, 5, 0);
const names = (id: string): string => id;

test("the goals page lists the goals, with New goal as one action on it", async () => {
  installDom();
  const call = goalsCall(async () => ({}), NOW, "active");
  const opened: string[] = [];
  const root = await mount(
    createRoot as never,
    <GoalsPage
      call={call}
      changes={undefined}
      now={NOW}
      me="usr_ilian"
      nameOf={names}
      openGoal={(id) => opened.push(id)}
      agents={[]}
      assistantId="agt_assistant"
    />,
  );
  await flush();
  assert.ok(find(root, "goals-page"), "the page is drawn");
  assert.ok(find(root, "goals-new"), "New goal is one action on it");
  assert.equal(find(root, "new-goal-outcome"), null, "no form until New goal is pressed");
  await press(find(root, "goals-new"));
  await flush();
  assert.ok(find(root, "new-goal-outcome"), "New goal opens the form");
});

test("a new goal whose finish line repeats its title shows the title once", async () => {
  installDom();
  const { page } = sampleGoals(NOW, "draft");
  const same = { ...page, goal: { ...page.goal, finish: { ...page.goal.finish, line: page.goal.title } } };
  const call = async (cap: string): Promise<unknown> => (cap === "goals.get" ? same : {});
  const root = await mount(
    createRoot as never,
    <GoalPage
      goalId={page.goal.id}
      call={call}
      changes={undefined}
      me="usr_ilian"
      nameOf={names}
      clock={() => ({ now: NOW, offsetMin: 0 })}
      conversationFor={() => ({}) as ConversationData}
      openTask={() => undefined}
      openAgent={() => undefined}
      pane={false}
    />,
  );
  await flush();
  assert.ok(find(root, "goal-title"), "the heading is there");
  assert.equal(find(root, "goal-finish"), null, "the same words are not said again under it");
});

test("with no AI account the plan says it needs one and offers the AI setup step", async () => {
  installDom();
  const { page } = sampleGoals(NOW, "active");
  const bare = { ...page, tasks: [], goal: { ...page.goal, threadId: "thr_goal" } };
  const call = async (cap: string): Promise<unknown> =>
    cap === "goals.get" ? bare : cap === "engine.account.resolve" ? { allowed: false } : {};
  const opened: unknown[] = [];
  const root = await mount(
    createRoot as never,
    <ConnectCtx.Provider
      value={{
        open: (async (w: unknown) => {
          opened.push(w);
        }) as never,
        version: 0,
      }}
    >
      <GoalPage
        goalId={page.goal.id}
        call={call}
        changes={undefined}
        me="usr_ilian"
        nameOf={names}
        clock={() => ({ now: NOW, offsetMin: 0 })}
        conversationFor={() => createSample("idle").data}
        openTask={() => undefined}
        openAgent={() => undefined}
        pane={false}
      />
    </ConnectCtx.Provider>,
  );
  await flush();
  const plan = textOf(find(root, "goal-plan"));
  assert.match(plan, /needs an AI account/);
  assert.doesNotMatch(plan, /researches first/);
  await press(find(root, "goal-plan-connect"));
  assert.deepEqual(opened, [{ kind: "ai" }]);
});

test("the Goals page is a route of its own, a tab like Tasks", async () => {
  const { fromHash, routeKeyOf } = await import("../mounts/route.ts");
  const s = fromHash("goals");
  assert.equal(s.route.view, "goals");
  assert.equal(routeKeyOf(s.route), "goals");
});
