// Beside a chat: what the server says about the whole piece of work. Done only on its yes, what is missing by name, the plan with how far it is, and the four tiles with their pages.
import test from 'node:test';
import assert from 'node:assert/strict';
import { findAll, textOf, type VNode } from './vnode.ts';
import type { SurfaceCtx } from '../surface.ts';
import type { Crew } from './queries.ts';
import { createSampleData } from './sample.ts';
import type { WorkTruth } from './work-truth.ts';
import { acts, boot, q, settle } from './test-boot.ts';

const read = (more: Partial<WorkTruth> = {}): WorkTruth => ({ at: 100, now: true, done: false, missing: [], rows: [], plan: [], ...more }) as WorkTruth;
const CREW: Crew = { total: 1, done: 0, working: 1, needs: 0, members: [{ id: 'h1', agent: 'mira', title: 'Read the contracts', state: 'working', chat: true }] };

const BUSY: WorkTruth['rows'] = [{ kind: 'helper', id: 'h1', agentId: 'mira', name: 'Helper', state: 'working', startedAt: 1 }];

async function open(work: WorkTruth | null, crew: Crew | null = null) {
  const sample = createSampleData();
  const data: SurfaceCtx['data'] = { ...sample.data, get: async (name, i) => (name === 'room.work' ? work : name === 'room.crew' ? crew : sample.data.get(name, i)) };
  const booted = await boot({ data });
  await settle();
  await booted.room.act('work-side');
  const side = (): VNode => findAll(booted.room.tree(), (v) => String(v.cls ?? '').split(' ').includes('wr-side'))[0]!;
  return { ...booted, said: () => textOf(side()) };
}

test('finished work is called All done, on the yes of the server', async () => {
  const { said } = await open(read({ done: true, plan: [{ agentId: 'mira', steps: [{ text: 'Find the file', state: 'done' }] }] }));
  assert.match(said(), /All done: Find the file\./);
});

test('work that is not finished says what is missing and never All done', async () => {
  const { said } = await open(read({ missing: [{ kind: 'stopped', text: 'Otto' }, { kind: 'step', text: 'Check the prices' }] }));
  assert.doesNotMatch(said(), /All done/);
  assert.match(said(), /Still to doOtto was stoppedCheck the prices/);
  assert.equal(said().split('Otto was stopped').length, 2, 'said once');
});

test('while somebody still works nothing is called done or missing', async () => {
  const { said } = await open(read({ done: true, missing: [{ kind: 'stopped', text: 'Otto' }], rows: BUSY }), CREW);
  assert.doesNotMatch(said(), /All done|Otto was stopped/);
  assert.match(said(), /Still working/);
});

test('a plan shows how far it is, and its button opens every step', async () => {
  const work = read({ plan: [{ agentId: 'mira', steps: [{ text: 'Find the file', state: 'done' }, { text: 'Repair it', state: 'open' }] }] });
  const { room, said } = await open(work);
  assert.match(said(), /Step 2 of 2/);
  assert.equal(q(room, 'wr-bar').length, 2);
  assert.doesNotMatch(said(), /Find the file/);
  await room.act('work-plan');
  assert.match(said(), /Find the file.*Repair it/);
  await room.act('instrument-back');
  assert.doesNotMatch(said(), /Find the file/);
});

test('a measured number has a tile that opens its page, and Back returns', async () => {
  const work = read({ numbers: { agents: [{ agentId: 'mira', context: { used: 50_000, window: 200_000 } }], accounts: [], othersBusy: [], computers: [] } });
  const { room, said } = await open(work);
  assert.deepEqual(acts(room, 'instrument').map((v) => v.data!['id']), ['context']);
  await room.act('instrument', { id: 'context' });
  assert.match(said(), /25% full, 50k of 200k tokens/);
  await room.act('instrument-back');
  assert.equal(acts(room, 'instrument').length, 1);
});

test('with a plan and somebody working, the button of the side carries the progress', async () => {
  const work = read({ plan: [{ agentId: 'mira', steps: [{ text: 'a', state: 'done' }, { text: 'b', state: 'open' }] }], rows: BUSY });
  const { room } = await open(work, CREW);
  assert.equal(q(room, 'wr-ring').length, 1);
  const none = await open(read({ rows: BUSY }), CREW);
  assert.equal(q(none.room, 'wr-ring').length, 0);
});

test('a chat without the read says what it always said', async () => {
  const { said } = await open(null);
  assert.match(said(), /Nothing is running in this chat\./);
});

test('a failure named under Still to do is not counted again below it', async () => {
  const rows = [{ kind: 'helper', id: 'h1', name: 'Assistant', state: 'failed', startedAt: 1 }];
  const { said } = await open(read({ missing: [{ kind: 'failed', rowId: 'h1', text: 'Assistant' }], rows }), CREW);
  assert.match(said(), /Assistant failed/);
  assert.doesNotMatch(said(), /1 (helper )?failed/);
});

test('Chat options carries what a narrow chat has no room for in its head', async () => {
  const { room } = await open(read({ rows: BUSY }), CREW);
  await room.act('cmopen');
  assert.deepEqual(q(room, 'rm-narrow').map((v) => v.data?.['act'] ?? v.act), ['menu', 'copyctx']);
});
