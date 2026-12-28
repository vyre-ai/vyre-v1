// The plan beside a chat: the steps the log knows (work-truth.ts), how far they are and how each one stands.
import type { WorkRow } from './rows.ts';
import type { WorkTruth } from './work-truth.ts';

export interface PlanView {
  steps: Array<WorkTruth['plan'][number]['steps'][number] & { agentId: string }>;
  done: number;
  total: number;
  /** the step it is on, from 1 */
  at: number;
}

export function planOf(read: WorkTruth | null | undefined): PlanView | null {
  const steps = (read?.plan ?? []).flatMap((p) => p.steps.map((s) => ({ ...s, agentId: p.agentId })));
  if (!steps.length) return null;
  const done = steps.filter((s) => s.state === 'done').length;
  return { steps, done, total: steps.length, at: Math.min(done + 1, steps.length) };
}

/** How each step stands, in words. Each agent is on the first of its steps that is not done, and that one says how the agent stands. */
export function stepWords(plan: PlanView, stateOf: (agentId: string) => WorkRow['state'] | undefined): string[] {
  const begun = new Set<string>();
  return plan.steps.map((step) => {
    if (step.state === 'done') return 'Done';
    if (step.state === 'waiting') return 'Waiting';
    if (begun.has(step.agentId)) return 'Next';
    begun.add(step.agentId);
    const state = stateOf(step.agentId);
    if (state === 'working') return 'Working on it';
    if (state === 'failed') return 'Failed';
    if (state === 'stopped') return 'Stopped';
    return state === 'waiting' || state === 'needs_you' ? 'Waiting' : 'Not done';
  });
}
