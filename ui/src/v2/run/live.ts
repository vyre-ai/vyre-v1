// The live map of the Automations surface: each name of queries.ts mapped to one capability of the product. A name with no map is answered from the sample and listed in GAPS.md.
import { knowFaces } from '../faces/shapes.ts';
import type { CapMap } from '../../../../generated/types.ts';
import type { LiveMaps } from '../provider/types.ts';
import { maps as shareMaps } from '../share/live.ts';
import { stepWords, plainKindTitle } from '../../../../lib/words/steps.ts';
import { refPicks } from '../../../../lib/trigger-fields.ts';
import { startKind } from './starts.ts';
import { fieldsOf } from './step-edit.ts';
import { SPLITS } from './step-graph.ts';
import { withWorker } from './working.ts';
import type { PastRun, StepForm, StepBuild, RunDetail, StepIo, TestRun } from './queries.ts';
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

/** The steps of one run, the last try of each. */
function oneRun(raw: CapMap['runs.steps']['out'], run: CapMap['runs.get']['out']['run']): RunDetail {
  const last = new Map<string, TestStep>();
  for (const s of raw.steps) if (s.attempt >= (last.get(s.step)?.attempt ?? 0)) last.set(s.step, s);
  return {
    status: run.status,
    ...(run.waitReason ? { waitReason: run.waitReason } : {}),
    ...(run.summary ? { summary: run.summary } : {}),
    test: run.kind === 'automation_test',
    closed: raw.closed === true,
    steps: [...last.values()].map((s) => ({ step: s.step, state: s.state, ...(s.error ? { why: s.error.message } : {}) })),
  };
}

function toLoop(a: AutoRow): Loop {
  return {
    id: a.id,
    p: groupOf(a),
    tl: a.name.slice(0, 24),
    n: a.name,
    when: a.triggers.map(startKind).join(', ') || 'When you run it',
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
    ...shareMaps.get,
    'run.board': { cap: 'automations.list', input: () => ({ limit: 200 }), out: (raw) => board(raw as CapMap['automations.list']['out']) },
    'run.versions': {
      cap: 'automations.versions',
      input: (i) => ({ automationId: (i as { id: string }).id }),
      out: (raw) => ({ versions: (raw as CapMap['automations.versions']['out']).versions.map((v) => ({ id: v.versionId, n: v.n, by: v.by, at: v.at, ...(v.reason ? { reason: v.reason } : {}) })) }),
    },
    'run.people': {
      cap: 'access.principals.list',
      input: () => ({ limit: 500 }),
      out: (raw) => {
        const all = (raw as CapMap['access.principals.list']['out']).principals;
        return { names: Object.fromEntries(all.map((p) => [p.id, p.name])), people: all.filter((p) => p.kind === 'person' && p.status === 'active').map((p) => ({ id: p.id, name: p.name })) };
      },
    },
    'run.groups': { cap: 'access.groups.list', input: () => ({}), out: (raw) => ({ rows: (raw as CapMap['access.groups.list']['out']).groups.map((g) => ({ id: g.id, name: g.name })) }) },
    'run.roles': { cap: 'access.roles.list', input: () => ({}), out: (raw) => ({ rows: (raw as CapMap['access.roles.list']['out']).roles.map((r) => ({ id: r.id, name: r.name })) }) },
    'run.channels': { cap: 'channels.list', input: () => ({}), out: (raw) => ({ rows: (raw as CapMap['channels.list']['out']).channels.filter((c) => !c.archived).map((c) => ({ id: c.channelId, name: c.name })) }) },
    'run.alerts': {
      cap: 'automations.get',
      input: (i) => ({ automationId: (i as { id: string }).id }),
      out: (raw) => {
        const a = (raw as CapMap['automations.get']['out']).automation;
        return { alerts: a.alerts, personal: a.kind === 'personal' };
      },
    },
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
        steps: ((raw as CapMap['automations.get']['out']).draft?.definition ?? (raw as CapMap['automations.get']['out']).automation.definition).nodes.map((n, i): Step => ({ id: n.id, t: stepWords(n, undefined, i + 1), ex: n.key === 'ai' || n.ai !== undefined ? 0 : 1 })),
        canEdit: (raw as CapMap['automations.get']['out']).canEdit === true,
        triggers: ((raw as CapMap['automations.get']['out']).draft?.definition ?? (raw as CapMap['automations.get']['out']).automation.definition).triggers,
        ...((raw as CapMap['automations.get']['out']).draft ? { rev: (raw as CapMap['automations.get']['out']).draft?.rev } : {}),
        // a change started on an older version can never go live: the server refuses it for everyone
        ...((raw as CapMap['automations.get']['out']).draft && (raw as CapMap['automations.get']['out']).draft?.baseVersion !== (raw as CapMap['automations.get']['out']).automation.version ? { stale: true } : {}),
      }),
    },
    'run.runs': {
      cap: 'runs.list',
      input: (i) => ({ scope: 'subject', subject: { type: 'automation', id: (i as { id: string }).id }, limit: 5 }),
      out: async (raw, _input, _also, call) => ({
        runs: await Promise.all(
          [...(raw as CapMap['runs.list']['out']).runs]
            .sort((a, b) => b.startedAt - a.startedAt)
            .map((x) => withWorker<PastRun>({ id: x.id, at: x.startedAt, status: x.status, ...(x.summary ? { summary: x.summary } : {}), ...(x.waitReason ? { waitReason: x.waitReason } : {}) }, x.id, call)),
        ),
      }),
    },
    'run.testSteps': {
      cap: 'runs.steps',
      input: (i) => ({ runId: (i as { runId: string }).runId, limit: 500 }),
      also: { cap: 'runs.get', input: (i) => ({ runId: (i as { runId: string }).runId }) },
      out: (raw, _input, also) => testRun((raw as CapMap['runs.steps']['out']).steps, (also as CapMap['runs.get']['out']).run.status),
    },
    'run.stepForm': {
      cap: 'automations.get',
      input: (i) => ({ automationId: (i as { id: string }).id }),
      also: { cap: 'automations.steps.list', input: () => ({ all: true }) },
      out: (raw, input, also): StepForm => {
        const got = raw as CapMap['automations.get']['out'];
        const definition = got.draft?.definition ?? got.automation.definition;
        const node = definition.nodes.find((n) => n.id === (input as { step: string }).step);
        if (!node) throw new Error('no such step');
        const kind = (also as CapMap['automations.steps.list']['out']).steps.find((s) => s.key === node.key);
        const ai = node.key === 'ai' && node.ai?.mode === 'task' ? (node.ai as { assigned?: { kind: string; id: string }; agentId?: string }) : undefined;
        const seat = ai && { value: ai.assigned ? (ai.assigned.kind === 'agent' ? ai.assigned.id : null) : (ai.agentId ?? ''), kind: got.automation.kind, ownerId: got.automation.ownerId };
        return { ...(seat ? { seat } : {}), title: node.title ?? '', kindWords: plainKindTitle(node.key, kind?.title), fields: fieldsOf(kind?.input, node.input, { pickWho: node.key !== 'ai' }), definition, version: got.automation.version, ...(got.draft ? { rev: got.draft.rev } : {}) };
      },
    },
    'run.seats': {
      cap: 'agents.list',
      input: () => ({ limit: 500 }),
      out: (raw) => ({ agents: ((raw as { agents?: Array<Record<string, unknown>> }).agents ?? []).map((a) => ({ id: String(a['agentId'] ?? ''), name: String(a['name'] ?? ''), kind: String(a['kind'] ?? ''), runtime: String(a['runtime'] ?? ''), ownerId: String(a['ownerId'] ?? '') })) }),
    },
    'run.build': {
      cap: 'automations.get',
      input: (i) => ({ automationId: (i as { id: string }).id }),
      also: { cap: 'automations.steps.list', input: () => ({ all: true }) },
      out: (raw, _input, also): StepBuild => {
        const got = raw as CapMap['automations.get']['out'];
        const kinds = (also as CapMap['automations.steps.list']['out']).steps.filter((s) => !SPLITS.has(s.key)).map((s) => ({ key: s.key, title: plainKindTitle(s.key, s.title) }));
        return { definition: got.draft?.definition ?? got.automation.definition, version: got.automation.version, ...(got.draft ? { rev: got.draft.rev } : {}), kinds };
      },
    },
    'run.startForm': {
      cap: 'automations.get',
      input: (i) => ({ automationId: (i as { id: string }).id }),
      also: { cap: 'automations.triggers.list', input: () => ({}) },
      out: (raw, _input, also): StepBuild => {
        const got = raw as CapMap['automations.get']['out'];
        const kinds = (also as CapMap['automations.triggers.list']['out']).triggers.map((t) => ({ key: t.key, title: t.title }));
        return { definition: got.draft?.definition ?? got.automation.definition, version: got.automation.version, ...(got.draft ? { rev: got.draft.rev } : {}), kinds };
      },
    },
    'run.types': { cap: 'schema.types.list', input: () => ({}), out: (raw) => ({ picks: refPicks('types', raw) }) },
    'run.forms': { cap: 'forms.list', input: () => ({}), out: (raw) => ({ picks: refPicks('forms', raw) }) },
    'run.journeys': { cap: 'journeys.list', input: () => ({}), out: (raw) => ({ picks: refPicks('journeys', raw) }) },
    'run.webhook': { cap: 'automations.webhook_url.get', input: (i) => ({ automationId: (i as { id: string }).id }), out: (raw) => ({ url: (raw as CapMap['automations.webhook_url.get']['out']).url }) },
    'run.one': {
      cap: 'runs.steps',
      input: (i) => ({ runId: (i as { runId: string }).runId, limit: 500 }),
      also: { cap: 'runs.get', input: (i) => ({ runId: (i as { runId: string }).runId }) },
      out: (raw, input, also, call) => withWorker(oneRun(raw as CapMap['runs.steps']['out'], (also as CapMap['runs.get']['out']).run), (input as { runId: string }).runId, call),
    },
    'run.io': {
      cap: 'runs.step_io',
      input: (i) => ({ runId: (i as { runId: string }).runId, step: (i as { step: string }).step }),
      out: (raw): StepIo => {
        const x = raw as CapMap['runs.step_io']['out'];
        return { input: x.input, output: x.output, hidden: x.hidden, truncated: x.truncated };
      },
    },
    'run.reads': {
      cap: 'automations.get',
      input: (i) => ({ automationId: (i as { id: string }).id }),
      out: (raw) => ({ reads: (raw as CapMap['automations.get']['out']).reads ?? [] }),
    },
  },
  act: {
    ...shareMaps.act,
    'run.saveStep': {
      cap: 'automations.draft.save',
      input: (i) => {
        const x = i as { id: string; definition: StepForm['definition']; expectedVersion?: number; expectedRev?: number };
        return { automationId: x.id, definition: x.definition, ...(x.expectedRev === undefined ? { expectedVersion: x.expectedVersion } : { expectedRev: x.expectedRev }) };
      },
      out: () => ({ ok: true }),
    },
    'run.goLive': {
      cap: 'automations.make_live',
      input: (i) => ({ automationId: (i as { id: string }).id, ...((i as { rev?: number }).rev === undefined ? {} : { expectedRev: (i as { rev: number }).rev }) }),
      out: () => ({ ok: true }),
    },
    'run.dropDraft': {
      cap: 'automations.draft.discard',
      input: (i) => ({ automationId: (i as { id: string }).id }),
      out: () => ({ ok: true }),
    },
    'run.test': {
      cap: 'automations.test',
      input: (i) => ({ automationId: (i as { id: string }).id }),
      out: (raw) => ({ runId: (raw as CapMap['automations.test']['out']).runId }),
    },
    'run.again': {
      cap: 'automations.replay',
      input: (i) => ({ automationId: (i as { id: string }).id, runId: (i as { runId: string }).runId, version: 'current', confirm: true }),
      out: (raw) => ({ runId: (raw as CapMap['automations.replay']['out']).runId }),
    },
    'run.resume': {
      cap: 'runs.retry',
      input: (i) => ({ runId: (i as { runId: string }).runId }),
      out: (raw) => ({ runId: (raw as CapMap['runs.retry']['out']).runId }),
    },
    'run.restore': {
      cap: 'automations.restore_version',
      input: (i) => ({ automationId: (i as { id: string }).id, versionId: (i as { versionId: string }).versionId }),
      out: () => ({ ok: true }),
    },
    'run.setAlerts': {
      cap: 'automations.alerts.set',
      input: (i) => ({ automationId: (i as { id: string }).id, alerts: (i as { alerts: unknown }).alerts }),
      out: () => ({ ok: true }),
    },
    'run.newWebhook': {
      cap: 'automations.webhook_url.rotate',
      input: (i) => ({ automationId: (i as { id: string }).id, confirm: true }),
      out: (raw) => ({ url: (raw as CapMap['automations.webhook_url.rotate']['out']).url }),
    },
    'run.stopRun': {
      cap: 'runs.stop',
      input: (i) => ({ runId: (i as { runId: string }).runId }),
      out: () => ({ ok: true }),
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
