// The plan beside a chat: how far it is, and how each step stands in words.
import test from 'node:test';
import assert from 'node:assert/strict';
import { planOf, stepWords } from './work-plan.ts';
import type { WorkRow } from './rows.ts';
import type { WorkTruth } from './work-truth.ts';

const read = (more: Partial<WorkTruth> = {}): WorkTruth => ({ at: 100_000, now: true, done: false, missing: [], rows: [], plan: [], ...more });

test('the plan says how far it is, and has no number without a plan', () => {
  assert.equal(planOf(read()), null);
  const p = planOf(read({ plan: [{ agentId: 'mira', steps: [{ text: 'Find', state: 'done' }, { text: 'Repair', state: 'open' }, { text: 'Try', state: 'open' }] }] }))!;
  assert.deepEqual([p.done, p.total, p.at], [1, 3, 2]);
});

test('the plan says which step is being worked on, and never calls that one not done', () => {
  const p = planOf(read({ plan: [{ agentId: 'mira', steps: [{ text: 'Find', state: 'done' }, { text: 'Repair', state: 'open' }, { text: 'Try', state: 'open' }] }] }))!;
  const as = (state: WorkRow['state'] | undefined) => stepWords(p, () => state);
  assert.deepEqual(as('working'), ['Done', 'Working on it', 'Next']);
  assert.deepEqual(as('failed'), ['Done', 'Failed', 'Next']);
  assert.deepEqual(as('stopped'), ['Done', 'Stopped', 'Next']);
  assert.deepEqual(as('needs_you'), ['Done', 'Waiting', 'Next']);
  assert.deepEqual(as(undefined), ['Done', 'Not done', 'Next']);
});
