// Every read and action of the "how the agents are getting better" surface.
import type { Grow } from './types.ts';

export interface Queries {
  /** Each agent's trend lines, what it knows, what it learned this week, what it set up on its own and the rules the person taught it. */
  'grow.board': { in: Record<string, never>; out: Grow };
}
export interface Actions {
  /** Remove a rule the person taught an agent. */
  'grow.removeRule': { in: { agent: string; index: number; rule: string }; out: { ok: true } };
}
