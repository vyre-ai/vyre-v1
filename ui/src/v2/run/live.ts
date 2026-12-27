// The live map of the Automations surface: each name of queries.ts mapped to one capability of the product. A name with no map is answered from the sample and listed in GAPS.md.
import { knowFaces } from '../faces/shapes.ts';
import type { CapMap } from '../../../../generated/types.ts';
import type { LiveMaps } from '../provider/types.ts';
import { stepWords } from '../../../../lib/words/steps.ts';
import type { PastRun, TestRun } from './queries.ts';
import type { Board, Loop, Project, Step } from './types.ts';

type AutoRow = CapMap['automations.list']['out']['automations'][number];

const word = (status: string): string =>
  status === 'succeeded' ? 'Succeeded' : status === 'failed' ? 'Failed' : status === 'waiting' ? 'Waiting' : status === 'stopped' ? 'Stopped' : 'Running';

const groupOf = (a: AutoRow): string => a.groupId ?? (a.kind === 'space' ? 'space' : 'mine');

const OVER = new Set(['succeeded', 'failed', 'stopped', 'cancelled', 'waiting']);

type TestStep = CapMap['runs.steps']['out']['steps'][number];

/** What one step of a test came to, in a person's words. A step still going says nothing yet. */
const cameTo = (s: TestStep): string =>
  s.state === 'succeeded' ? 'Passed.' : s.state === 'skipped' ? 'Skipped.' : s.state === 'waiting' ? 'Would wait here.' : s.state === 'failed' || s.state === 'stopped' ? (s.error?.message ?? 'Stopped here.') : '';

function testRun(steps: TestStep[], status: string): TestRun {
  const bad = status === 'failed' || status === 'stopped' || status === 'cancelled';
  return { state: !OVER.has(status) ? 'running' : bad ? 'stopped' : 'passed', lines: Object.fromEntries(steps.map((s) => [s.step, cameTo(s)])) };
}

function toLoop(a: AutoRow): Loop {
  return {
    id: a.id,
    p: groupOf(a),
    tl: a.name.slice(0, 24),
    n: a.name,
    when: a.triggers.join(', ') || 'When you run it',
    a: a.keeper ?? '',
    owner: a.ownerId,
    kept: true,
    last: a.lastRun ? word(a.lastRun.status) : 'Not run yet',
    ...(a.lastRun?.why ? { failed: a.lastRun.why } : {}),
    next: a.status === 'on' ? 'On the next trigger' : a.status === 'draft' ? 'Not on yet' : 'Paused',
    uses: '',
    ticks: [],
    hist: [],
    /* what happens after sleep is not saved by anything, so it is not offered */
    ev: true,
    /* the list says what it does and whether a model decides. The steps are read when its page is opened */
    steps: {
      sentence: a.usesAi ? 'Uses AI: an agent decides part of it.' : 'No AI. It runs the same way every time.',
      who: 'Uses AI',
      list: [],
    },
    paused: a.status !== 'on',
    shared: a.kind === 'space',
    ...(a.sentence ? { sum: a.sentence } : {}),
  };
}

/** The list as a board: automations grouped by their group, their steps and runs are read when one is opened. */
function board(raw: CapMap['automations.list']['out']): Board {
  const loops = raw.automations.map(toLoop).sort((x, y) => x.p.localeCompare(y.p));
  const names: Record<string, string> = { mine: 'Mine', space: 'Shared' };
  const ids = [...new Set(loops.map((l) => l.p))];
  const projects: Project[] = ids.map((id) => ({ id, n: names[id] ?? id, num: '', lead: '' }));
  return { projects, loops, agents: [], templates: [], fail: null };
}

export const maps: LiveMaps = {
  get: {
    'run.board': { cap: 'automations.list', input: () => ({ limit: 200 }), out: (raw) => board(raw as CapMap['automations.list']['out']) },
    'run.blocked': {
      cap: 'automations.readiness',
      input: (i) => ({ automationId: (i as { id: string }).id }),
      out: (raw) => {
        const b = (raw as CapMap['automations.readiness']['out']).blocked?.[0];
        return b ? { line: b.line, ai: b.fix.kind === 'ai_account' } : null;
      },
    },
    'run.agents': {
      cap: 'agents.list',
      input: () => ({ limit: 500 }),
      out: (raw) => {
        const rows = (raw as CapMap['agents.list']['out']).agents;
        knowFaces(rows);
        // whose Chief of Staff each one is: a person who has one marked is not also answered for by an older private agent
        const chiefOwners = new Set(rows.filter((r) => r.chief === true).map((r) => r.ownerId));
        return { agents: rows.map((r) => ({ id: r.agentId, name: r.name, assistantOf: r.chief === true || (r.kind === 'assistant' && !chiefOwners.has(r.ownerId)) ? r.ownerId : undefined })) };
      },
    },
    'run.steps': {
      cap: 'automations.get',
      input: (i) => ({ automationId: (i as { id: string }).id }),
      out: (raw) => ({
        steps: (raw as CapMap['automations.get']['out']).automation.definition.nodes.map((n, i): Step => ({ id: n.id, t: stepWords(n, undefined, i + 1), ex: n.key === 'ai' || n.ai !== undefined ? 0 : 1 })),
      }),
    },
    'run.runs': {
      cap: 'runs.list',
      input: (i) => ({ scope: 'subject', subject: { type: 'automation', id: (i as { id: string }).id }, limit: 5 }),
      out: (raw) => ({
        runs: [...(raw as CapMap['runs.list']['out']).runs]
          .sort((a, b) => b.startedAt - a.startedAt)
          .map((x): PastRun => ({ id: x.id, at: x.startedAt, status: x.status, ...(x.summary ? { summary: x.summary } : {}), ...(x.waitReason ? { waitReason: x.waitReason } : {}) })),
      }),
    },
    'run.testSteps': {
      cap: 'runs.steps',
      input: (i) => ({ runId: (i as { runId: string }).runId, limit: 500 }),
      also: { cap: 'runs.get', input: (i) => ({ runId: (i as { runId: string }).runId }) },
      out: (raw, _input, also) => testRun((raw as CapMap['runs.steps']['out']).steps, (also as CapMap['runs.get']['out']).run.status),
    },
    'run.reads': {
      cap: 'automations.get',
      input: (i) => ({ automationId: (i as { id: string }).id }),
      out: (raw) => ({ reads: (raw as CapMap['automations.get']['out']).reads ?? [] }),
    },
  },
  act: {
    'run.test': {
      cap: 'automations.test',
      input: (i) => ({ automationId: (i as { id: string }).id }),
      out: (raw) => ({ runId: (raw as CapMap['automations.test']['out']).runId }),
    },
    'run.pause': {
      cap: 'automations.set_enabled',
      input: (i) => ({ automationId: (i as { id: string }).id, enabled: !(i as { paused: boolean }).paused }),
      out: () => ({ ok: true }),
    },
    'run.runNow': {
      cap: 'automations.run',
      input: (i) => ({ automationId: (i as { id: string }).id, idempotencyKey: `run-now-${(i as { id: string }).id}-${crypto.randomUUID()}` }),
      out: () => ({ hist: ['Now', 'Started'] }),
    },
  },
};
