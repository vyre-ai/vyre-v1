// The live map of "how the agents are getting better": the agents and their roles from `agents.list`. Everything else is answered from the sample and listed in GAPS.md.
import type { CapMap } from '../../../../generated/types.ts';
import type { LiveMaps } from '../provider/types.ts';
import type { Grow, GrowAgent } from './types.ts';

function board(raw: CapMap['agents.list']['out']): Grow {
  const agents: Record<string, GrowAgent> = {};
  const order: string[] = [];
  for (const a of raw.agents) {
    if (a.kind === 'assistant') continue;
    order.push(a.agentId);
    agents[a.agentId] = { name: a.name, role: a.role ?? '', ask: 0, head: '', first: [0, 0], asks: [0, 0], sf: [], sa: [], knows: [], skills: [], set: [], rules: [], sum: a.role ?? '' };
  }
  return { order, agents, teamLead: '' };
}

export const maps: LiveMaps = {
  get: { 'grow.board': { cap: 'agents.list', input: () => ({}), out: (raw) => board(raw as CapMap['agents.list']['out']) } },
};
