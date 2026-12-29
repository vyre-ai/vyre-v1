// The daemon's budget door for model steps (K9): one hold book per Space, a ledger bound to the engine and the goals, and the thread's project read from the chat itself. The engine's session opener takes this as
// `stepBudget` (host/src/seams/engine-session.ts); with none, no step reserves anything and a turn is metered when it ends.
import { budgetLine } from "../../../kernel/src/door/budget.ts";
import type { BudgetHit } from "../../../kernel/src/door/budget.ts";
import { createStepBudget } from "./step-budget.ts";
import { createHostBudgetSource, onlyHeld } from "./budget-source.ts";
import { FAILURE_WORDS, GOAL_BUDGET, GOAL_BUDGET_BUSY, SPEND_LIMIT } from "../../../lib/words/failure.ts";
import { projectOfChat } from "../../../lib/chat-project.ts";
import type { ChatScope } from "../../../lib/chat-project.ts";

export const SPEND_UNAVAILABLE_LINE = "Spending cannot be checked right now, so this step did not run. Try again in a moment.";

const BUSY_LINE = `${FAILURE_WORDS[GOAL_BUDGET_BUSY]!.what} This goes on when that is finished.`;

export const VIEW_ONLY_LINE = "You can look at this project, but spending its budget takes a member of it. Ask one.";

/** The person may see the project and no more: their turn would be paid by a budget they have no part in. */
export class ViewOnlyError extends Error {}

export interface StepBudgetPortDeps {
  /** the host's own call as the system (engine.spend.*, goals.*) */
  call(cap: string, input: unknown): Promise<unknown>;
  /** a call as a person: the chat is read as the person it runs for, as the engine reads it (a system call cannot read a chat) */
  callAs(person: string, cap: string, input: unknown): Promise<unknown>;
  now(): number;
  log?(msg: string, attrs?: Record<string, unknown>): void;
  /** may this person use the project (more than look at it)? A step of a chat in a project is charged to the project's budget, so only a member of it may start one. */
  mayUse(person: string, projectId: string): boolean;
}

/**
 * The project a chat belongs to: by the one rule in lib/chat-project.ts, or an explicit null (a chat outside any project counts against the Space). Read once, when the step is reserved, from threads.get as the system;
 * a chat that cannot be read throws, so the step is refused: a guess would skip the project's cap.
 */
export async function projectOfThread(callAs: StepBudgetPortDeps["callAs"], thread: string | undefined, asker: string | undefined, call: StepBudgetPortDeps["call"]): Promise<string | null> {
  if (thread === undefined) return null;
  // an Automation step runs on a thread of its own making (thr_step<hash>, modules/engine/step-turn.ts) that is no chat: it has no project to read, so it counts against the Space
  if (thread.startsWith("thr_step")) return null;
  if (thread.startsWith("oneshot_")) return null; // a one-shot job (engine.complete) has no chat and no project: it counts against the Space, as every other reader of this id treats it
  if (asker === undefined) throw new Error(`the chat ${thread} has no asker, so its project cannot be read`);
  const got = (await callAs(asker, "threads.get", { threadId: thread })) as { thread?: ChatScope } | null;
  if (!got?.thread) throw new Error(`the chat ${thread} could not be read, so its project is not known`);
  return projectOfChat(got.thread, {
    goal: async (goalId) => {
      const goal = (await callAs(asker, "goals.get", { goalId })) as { goal?: { projectId?: unknown } } | null;
      if (!goal?.goal) throw new Error(`the goal ${goalId} of the chat ${thread} could not be read, so its project is not known`);
      return goal.goal;
    },
    // asked as the server: who works on a task need not be able to read the tasks above it, and its money counts all the same
    task: async (taskId) => {
      const of = (await call("goals.of_task", { taskId })) as { projectId?: unknown } | null;
      if (!of) throw new Error(`the task ${taskId} of the chat ${thread} could not be read, so its project is not known`);
      return of;
    },
  });
}

export function createStepBudgetPort(d: StepBudgetPortDeps) {
  const sb = createStepBudget({
    clock: { now: d.now },
    source: createHostBudgetSource({ call: d.call, now: d.now, ...(d.log ? { log: d.log } : {}) }),
    projectOfThread: async (t, a) => {
      const project = await projectOfThread(d.callAs, t, a, d.call);
      if (project !== null && a !== undefined && !d.mayUse(a, project)) throw new ViewOnlyError(`${a} may only view ${project}`);
      return project;
    },
    limitsOf: async (asker, agentId) => {
      const got = (await d.call("engine.spend.limits_of", { ...(asker ? { asker } : {}), ...(agentId ? { agentId } : {}) })) as { scopes?: unknown } | null;
      if (!Array.isArray(got?.scopes)) throw new Error("the spending limits could not be read");
      return got.scopes.map(String);
    },
  });
  /** The ledger or the chat could not be read: the step is refused with this line, never let through (fail closed). */
  const unavailable = { unavailable: true } as const;
  const port = {
    reserve: async (r: { thread: string | null; asker?: string | null; agentId?: string | null; ceilingMicros: number; lifeMs: number }) => {
      try {
        return await sb.reserve({ thread: r.thread ?? undefined, asker: r.asker ?? undefined, agentId: r.agentId ?? undefined, ceilingMicros: r.ceilingMicros, lifeMs: r.lifeMs });
      } catch (e) {
        if (!(e instanceof ViewOnlyError)) d.log?.("spending could not be checked, so a step was refused", { error: e instanceof Error ? e.message : String(e) });
        return { ok: false as const, hit: (e instanceof ViewOnlyError ? { viewOnly: true } : unavailable) as unknown };
      }
    },
    line: (hit: unknown): string => {
      const h = hit as { unavailable?: boolean; viewOnly?: boolean } | null;
      return h?.viewOnly === true ? VIEW_ONLY_LINE : h?.unavailable === true ? SPEND_UNAVAILABLE_LINE : port.code(hit) === GOAL_BUDGET_BUSY ? BUSY_LINE : ((hit as BudgetHit).say ?? budgetLine(hit as BudgetHit));
    },
    /** Only a goal's budget (a project's scope) is waited for: for its turn when running steps hold the room, else for a raise. A limit of the Space, a person or an agent ends the turn and says so; so do a person who may only look and an unreadable ledger, with no code. */
    code: (hit: unknown): string | undefined => {
      const scope = String((hit as { scope?: unknown } | null)?.scope ?? "");
      if (scope === "") return undefined;
      return !scope.startsWith("project:") ? SPEND_LIMIT : onlyHeld(hit as BudgetHit) ? GOAL_BUDGET_BUSY : GOAL_BUDGET;
    },
    sweep: () => sb.sweep(),
  };
  return port;
}

/**
 * The composition root's check: an engine host that has session ports (the Vault is there) must carry the budget door. Without it no step reserves anything and every limit is silently off, so a missing wire
 * stops the daemon from starting instead of turning limits off.
 */
export function withBudgetDoor<T extends { session?: { stepBudget?: unknown } | undefined }>(seam: T): T {
  if (seam.session !== undefined && seam.session.stepBudget === undefined)
    throw new Error("the engine host was built without its budget door (stepBudget): model steps would not reserve any money");
  return seam;
}
