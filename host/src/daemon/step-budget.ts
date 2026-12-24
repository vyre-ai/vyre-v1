// The host half of K9: a model step or a paid tool reserves its ceiling before it runs and settles to its real cost after (kernel/src/door/budget.ts). The one thing the host decides is the project, and it
// decides it ONCE, at reserve time, from the thread the step runs in. The reservation carries that project, and the cost row is stamped with it (record gets it as its second argument); nothing looks the
// project up again at settle time, so moving a chat out of its project while a step runs cannot lower the project's used figure (b3 K9 question 4).
import { createBudget } from "../../../kernel/src/door/budget.ts";
import type { Budget, BudgetSource, Refused, Reservation } from "../../../kernel/src/door/budget.ts";

export interface StepBudgetDeps {
  clock: { now(): number };
  /** the ledger: the engine's cost rows (used), its spend caps (limit), the ask in the log (asked) and the charge for a hold that ran out (charge) */
  source: BudgetSource;
  /** the project a thread belongs to right now, or an explicit null (a chat outside any project: the Space budget). Never undefined: an unknown thread throws at reserve, because a skipped project would skip its cap (b3 K9-9). */
  projectOfThread(thread: string | undefined, asker: string | undefined): string | null | Promise<string | null>;
  /** the other limits this step counts against: the Space's day, the person's and the agent's day and month. Only those that are set. */
  limitsOf?(asker: string | undefined, agentId: string | undefined): Promise<readonly string[]>;
}

export interface StepBudget {
  budget: Budget;
  reserve(a: { thread?: string | undefined; asker?: string | undefined; agentId?: string | undefined; ceilingMicros: number; lifeMs?: number | undefined }): Promise<Reservation | Refused>;
  sweep(): Promise<void>;
}

export function createStepBudget(d: StepBudgetDeps): StepBudget {
  const budget = createBudget(d.source, d.clock);
  return {
    budget,
    async reserve({ thread, asker, agentId, ceilingMicros, lifeMs }) {
      const project = await d.projectOfThread(thread, asker);
      const also = (await d.limitsOf?.(asker, agentId)) ?? [];
      return budget.reserve({ project, ceilingMicros, also, ...(lifeMs !== undefined ? { lifeMs } : {}), ...(thread !== undefined ? { ref: thread } : {}), ...(asker !== undefined ? { who: asker } : {}) });
    },
    sweep: () => budget.sweep(),
  };
}
