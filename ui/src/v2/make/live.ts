// The live map of "what a project is made of". One name, one capability; every other name is answered from the sample and listed in GAPS.md.
import type { CapMap } from '../../../../generated/types.ts';
import type { LiveMaps } from '../provider/types.ts';
import type { Made, Part, PartItem } from './types.ts';

const names = (xs: string[]): string => (xs.length > 4 ? xs.slice(0, 3).join(', ') + ` and ${xs.length - 3} more` : xs.join(', '));
const part = (k: string, name: string, items: PartItem[], sum: string): Part => ({ k, n: items.length, name, sum, items });

/** The team and what is under way now, from the project's crew. */
function made(crew: CapMap['projects.crew']['out']): Made {
  const parts: Part[] = [];
  const team: PartItem[] = crew.teammates.map((t) => [t.name, t.roleLine ?? t.role, 'agent', t.agentId]);
  if (team.length) parts.push(part('agents', 'Agents', team, names(team.map((x) => x[0]))));
  const tasks: PartItem[] = crew.helpers.filter((h) => h.state === 'working' || h.state === 'needs_you').map((h) => [h.title, h.name ?? h.state, 'agent', h.agentId]);
  if (tasks.length) parts.push(part('tasks', 'Tasks', tasks, 'Under way right now'));
  return { lead: '', parts, guards: [] };
}

export const maps: LiveMaps = {
  get: {
    'make.made': { cap: 'projects.crew', input: (i) => ({ projectId: (i as { id: string }).id }), out: (raw) => made(raw as CapMap['projects.crew']['out']) },
  },
};
