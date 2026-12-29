// The daemon's step budget port: the project comes from the chat itself, a chat with none counts against the Space, an unknown chat is refused, and a $0.05 goal stops the next step with the plain line.
import { SPEND_LIMIT } from "../../lib/words/failure.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { createStepBudgetPort, projectOfThread } from "../src/daemon/step-budget-port.ts";

/** The server's answer for a task of no goal. */
const noGoal = async (cap: string, input: unknown): Promise<unknown> => {
  assert.equal(cap, "goals.of_task");
  const { taskId } = input as { taskId: string };
  if (taskId === "tsk_unread") throw new Error("the task cannot be read");
  return taskId === "tsk_goal" ? { projectId: "prj_goal" } : {};
};
const threads: Record<string, { scopeType?: string; scopeId?: string; projectId?: string } | undefined> = {
  thr_in: { scopeType: "project", scopeId: "prj_a" },
  thr_out: { scopeType: "space" },
  thr_main: { projectId: "prj_a" },
  thr_task: { scopeType: "task", scopeId: "tsk_1", projectId: "prj_a" },
  thr_task_goal: { scopeType: "task", scopeId: "tsk_goal" },
  thr_task_moved: { scopeType: "task", scopeId: "tsk_goal", projectId: "prj_a" },
  thr_task_loose: { scopeType: "task", scopeId: "tsk_1" },
  thr_task_unread: { scopeType: "task", scopeId: "tsk_unread" },
  thr_goal: { scopeType: "goal", scopeId: "gol_in" },
  thr_goal_loose: { scopeType: "goal", scopeId: "gol_loose" },
  thr_goal_gone: { scopeType: "goal", scopeId: "gol_gone" },
};
const goals: Record<string, { projectId?: string } | undefined> = { gol_in: { projectId: "prj_a" }, gol_loose: {} };
const callThreads = async (person: string, cap: string, input: unknown): Promise<unknown> => {
  if (person !== "usr_dana") throw new Error("not yours");
  if (cap === "goals.get") {
    const g = goals[(input as { goalId: string }).goalId];
    if (!g) throw new Error("no such goal");
    return { goal: g };
  }
  if (cap !== "threads.get") throw new Error(cap);
  const t = threads[(input as { threadId: string }).threadId];
  if (!t) throw new Error("no such chat");
  return { thread: t };
};

test("projectOfThread: the project the chat is scoped to, an explicit null for a chat outside any, a throw for a chat that cannot be read", async () => {
  assert.equal(await projectOfThread(callThreads, "thr_in", "usr_dana", noGoal), "prj_a");
  assert.equal(await projectOfThread(callThreads, "thr_out", "usr_dana", noGoal), null);
  assert.equal(await projectOfThread(callThreads, "thr_main", "usr_dana", noGoal), "prj_a", "a chat that only names its project, as a project's main chat does");
  assert.equal(await projectOfThread(callThreads, "thr_task", "usr_dana", noGoal), "prj_a");
  assert.equal(await projectOfThread(callThreads, "thr_task_goal", "usr_dana", noGoal), "prj_goal", "a task's chat counts for the goal the task works for");
  assert.equal(await projectOfThread(callThreads, "thr_task_moved", "usr_dana", noGoal), "prj_goal", "naming another project does not move the goal's money");
  assert.equal(await projectOfThread(callThreads, "thr_task_loose", "usr_dana", noGoal), null, "a task of no goal: the Space");
  await assert.rejects(projectOfThread(callThreads, "thr_task_unread", "usr_dana", noGoal), /cannot be read/);
  assert.equal(await projectOfThread(callThreads, "thr_goal", "usr_dana", noGoal), "prj_a", "a goal's own chat is in the goal's project");
  assert.equal(await projectOfThread(callThreads, "thr_goal_loose", "usr_dana", noGoal), null, "a goal with no project: the Space");
  await assert.rejects(projectOfThread(callThreads, "thr_goal_gone", "usr_dana", noGoal), /no such goal/);
  assert.equal(await projectOfThread(callThreads, undefined, undefined, noGoal), null);
  await assert.rejects(projectOfThread(callThreads, "thr_in", undefined, noGoal), /no asker/);
  await assert.rejects(projectOfThread(callThreads, "thr_in", "usr_other", noGoal), /not yours/);
  await assert.rejects(projectOfThread(callThreads, "thr_gone", "usr_dana", noGoal), /no such chat/);
  await assert.rejects(projectOfThread(async () => ({}), "thr_in", "usr_dana", noGoal), /could not be read/);
});

test("a goal budget of $0.05 stops the next step in a project chat with the plain line, and a chat outside the project is not stopped by it", async () => {
  const spent = { project: 40_000, space: 40_000 };
  const calls: string[] = [];
  const port = createStepBudgetPort({
    now: () => 1_000,
    mayUse: () => true,
    callAs: async (person, cap, input) => (cap.startsWith("goals.") || cap === "agents.get" ? ledger(cap, input) : callThreads(person, cap, input)),
    call: (cap, input) => ledger(cap, input),
  });
  async function ledger(cap: string, input: unknown): Promise<unknown> {
      calls.push(cap);
      const i = input as Record<string, unknown>;
      if (cap === "engine.spend.used") return { micros: i["scope"] === "space" ? spent.space : spent.project };
      if (cap === "engine.spend.limits_of") return { scopes: [] };
      if (cap === "engine.spend.limit") return { micros: null };
      if (cap === "goals.project_budgets") return { goals: [{ goalId: "gol_a", budgetMicros: 50_000, startedAt: 1 }] };
      if (cap === "goals.get") return { goal: { title: "Brief", owner: "usr_dana", createdAt: 1, budget: { spendMicros: 50_000 } } };
      return {};
  }
  const stopped = await port.reserve({ thread: "thr_in", asker: "usr_dana", ceilingMicros: 20_000, lifeMs: 60_000 });
  assert.equal(stopped.ok, false);
  assert.match(stopped.ok === false ? port.line(stopped.hit) : "", /This project's budget of \$0\.05 would be passed.*Raise it to go on\./);
  assert.ok(calls.includes("goals.budget_card"), "the card for the goal");
  const outside = await port.reserve({ thread: "thr_out", asker: "usr_dana", ceilingMicros: 20_000, lifeMs: 60_000 });
  assert.equal(outside.ok, true, "the Space has no budget, and this chat is in no project");
  const gone = await port.reserve({ thread: "thr_gone", asker: "usr_dana", ceilingMicros: 20_000, lifeMs: 60_000 });
  assert.equal(gone.ok, false, "a chat that cannot be read refuses the step");
});

test("withBudgetDoor: an engine host with session ports and no budget door does not start; one with it, or with no session ports at all, passes", async () => {
  const { withBudgetDoor } = await import("../src/daemon/step-budget-port.ts");
  assert.throws(() => withBudgetDoor({ session: {} }), /without its budget door/);
  const ok = { session: { stepBudget: {} } };
  assert.equal(withBudgetDoor(ok), ok);
  const unbound = {};
  assert.equal(withBudgetDoor(unbound), unbound, "no Vault, no session opener, nothing to reserve");
});

test("a ledger that cannot answer refuses the step with the plain line instead of throwing or letting it through", async () => {
  const { SPEND_UNAVAILABLE_LINE } = await import("../src/daemon/step-budget-port.ts");
  const port = createStepBudgetPort({
    now: () => 1_000,
    mayUse: () => true,
    callAs: callThreads,
    call: async (cap) => {
      if (cap === "engine.spend.limit") throw new Error("the setting cannot be read");
      return {};
    },
  });
  const r = await port.reserve({ thread: "thr_out", asker: "usr_dana", ceilingMicros: 5, lifeMs: 60_000 });
  assert.equal(r.ok, false);
  assert.equal(r.ok === false ? port.line(r.hit) : "", SPEND_UNAVAILABLE_LINE);
  const unknown = await port.reserve({ thread: "thr_gone", asker: "usr_dana", ceilingMicros: 5, lifeMs: 60_000 });
  assert.equal(unknown.ok === false ? port.line(unknown.hit) : "", SPEND_UNAVAILABLE_LINE, "a chat that cannot be read refuses too");
});

test("a person who can only view the project is refused with the plain line, before any figure is read, and a member is not", async () => {
  const { VIEW_ONLY_LINE } = await import("../src/daemon/step-budget-port.ts");
  const calls: string[] = [];
  const mk = (mayUse: boolean) =>
    createStepBudgetPort({
      now: () => 1_000,
      mayUse: (person, project) => (calls.push(`${person}:${project}`), mayUse),
      callAs: callThreads,
      call: async (cap) => {
        calls.push(cap);
        return cap === "engine.spend.limits_of" ? { scopes: [] } : cap === "goals.project_budgets" ? { goals: [] } : cap === "engine.spend.limit" ? { micros: null } : {};
      },
    });
  const viewer = await mk(false).reserve({ thread: "thr_in", asker: "usr_dana", ceilingMicros: 5, lifeMs: 60_000 });
  assert.equal(viewer.ok, false);
  assert.equal(viewer.ok === false ? mk(false).line(viewer.hit) : "", VIEW_ONLY_LINE);
  assert.deepEqual(calls, ["usr_dana:prj_a"], "nothing about the budget was read for a view-only person");
  assert.equal((await mk(true).reserve({ thread: "thr_in", asker: "usr_dana", ceilingMicros: 5, lifeMs: 60_000 })).ok, true);
  assert.equal((await mk(false).reserve({ thread: "thr_main", asker: "usr_dana", ceilingMicros: 5, lifeMs: 60_000 })).ok, false, "also not through the project's main chat");
  assert.equal((await mk(false).reserve({ thread: "thr_out", asker: "usr_dana", ceilingMicros: 5, lifeMs: 60_000 })).ok, true, "a chat outside any project asks nothing of the project");
});

test("a one-shot job (thread oneshot_*) has no chat to read: it counts against the Space and no chat is asked for", async () => {
  const asked: string[] = [];
  const callAs = async (_a: string, cap: string) => { asked.push(cap); throw new Error("no chat"); };
  assert.equal(await projectOfThread(callAs, "oneshot_mxs3tyqk", "usr_a", noGoal), null);
  assert.deepEqual(asked, []);
});

test("an Automation step's own thread (thr_step*) is no chat: it counts against the Space and no chat is read", async () => {
  const asked: string[] = [];
  const callAs = async (_a: string, cap: string) => { asked.push(cap); throw new Error("There is no thread by that name that you can see."); };
  assert.equal(await projectOfThread(callAs, "thr_step845a781e", "usr_olivia", noGoal), null);
  assert.deepEqual(asked, []);
});

test("only a goal's budget says its own reason: the Space's limit, a project one may only view and an unreadable ledger do not wait for a raise", () => {
  const port = createStepBudgetPort({ now: () => 1_000, mayUse: () => true, callAs: callThreads, call: async () => ({}) });
  const hit = { used: 1, reserved: 0, ceiling: 1, limit: 1 };
  assert.equal(port.code({ ...hit, scope: "project:prj_a" }), "engine.goal_budget");
  for (const scope of ["space", "space:day", "person:usr_dana:day", "agent:agt_x:month"]) assert.equal(port.code({ ...hit, scope }), SPEND_LIMIT, scope);
  assert.equal(port.code({ viewOnly: true }), undefined);
  assert.equal(port.code({ unavailable: true }), undefined);
  assert.equal(port.code(null), undefined);
});

test("a budget that only running steps hold says it is busy, in its own words, and one that is really used up does not", () => {
  const port = createStepBudgetPort({ now: () => 1_000, mayUse: () => true, callAs: callThreads, call: async () => ({}) });
  const hit = { scope: "project:prj_a", used: 10, reserved: 60, ceiling: 40, limit: 50 };
  assert.equal(port.code(hit), "engine.goal_budget_busy");
  assert.doesNotMatch(port.line(hit), /Raise/);
  assert.equal(port.code({ ...hit, used: 11 }), "engine.goal_budget");
  assert.match(port.line({ ...hit, used: 11 }), /Raise it to go on/);
  assert.equal(port.code({ ...hit, scope: "space" }), SPEND_LIMIT, "the Space's limit still ends the turn");
});
