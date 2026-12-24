// What a project cost, on the sample set (browser, shared harness) and through the live map (fake client, no browser).
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';
import { createTestClock } from '../clock.ts';
import { closeBrowser, openSurface } from '../harness/browser.ts';
import { createLiveProvider } from '../provider/index.ts';
import { maps } from './live.ts';
import type { Spent } from './types.ts';

after(closeBrowser);

async function boot(id: string): Promise<Page> {
  const s = await openSurface('phone', { view: 'spent', id, size: { width: 390, height: 844 } });
  await s.waitFor('.mh1');
  return s.page as unknown as Page;
}
const flat = async (p: Page, sel: string): Promise<string> => (await p.locator(sel).first().innerText()).replace(/\s+/g, ' ').trim();

test('one total, then by tool and by thread, biggest first; the project small above Spent', async () => {
  const p = await boot('calls');
  assert.equal(await flat(p, '.mh1'), 'Spent $212');
  assert.deepEqual(await p.locator('.at h4').allInnerTexts(), ['By tool', 'By thread']);
  assert.match(await flat(p, '.spr >> nth=0'), /^Instantly \$/);
  assert.equal(await p.locator('.spr').evaluateAll((n) => n.every((x) => /^\S.*\$\d/.test((x.textContent ?? '').trim()))), true);
  assert.equal(await flat(p, '.at-top .cap'), 'Book 10 demo calls Spent');
  await p.close();
});

test('the live map reads engine.spend.by_project: micros to dollars, zero rows dropped, nothing at zero', async () => {
  const calls: Array<{ cap: string; input: unknown }> = [];
  const answer = { totalMicros: 212_500_000, byTool: [{ tool: 'Instantly', micros: 58_000_000 }, { tool: 'Twilio', micros: 0 }], byDay: [], byThread: [{ threadId: 'th1', micros: 81_250_000 }, { threadId: 'th2', micros: 0 }] };
  const titled = { ...answer, name: 'Book 10 demo calls', otherMicros: 12_000_000, byThread: [{ threadId: 'th1', title: 'Version 3 copy', micros: 81_250_000 }] };
  const p = createLiveProvider({ call: async (cap, input) => (calls.push({ cap, input }), answer) }, maps, createTestClock());
  const s = (await p.get('phone.spent', { id: 'g1' })) as Spent;
  assert.deepEqual(calls[0], { cap: 'engine.spend.by_project', input: { projectId: 'g1' } });
  assert.equal(s.total, '$212.5');
  assert.deepEqual(s.byTool, [['Instantly', '$58']]);
  assert.deepEqual(s.byThread, [['th1', '$81.25']]);
  const t = createLiveProvider({ call: async () => titled }, maps, createTestClock());
  assert.equal(((await t.get('phone.spent', { id: 'g1' })) as Spent).project.n, 'Book 10 demo calls');
  assert.deepEqual(((await t.get('phone.spent', { id: 'g1' })) as Spent).byThread, [['Version 3 copy', '$81.25'], ['Other', '$12']]);
  const z = createLiveProvider({ call: async () => ({ totalMicros: 0, byTool: [], byDay: [], byThread: [] }) }, maps, createTestClock());
  assert.equal(((await z.get('phone.spent', { id: 'g1' })) as Spent).total, '');
});

test('Usage’s money is engine.spend.by_space: one total, projects by name, zero hidden; minutes are absent, not zero', async () => {
  const calls: string[] = [];
  const answer = { totalMicros: 386_000_000, byProject: [{ projectId: 'a', name: 'Book 10 demo calls', micros: 212_000_000 }, { projectId: 'b', name: 'Brand refresh', micros: 0 }, { projectId: 'c', name: 'New site', micros: 64_000_000 }], noProjectMicros: 5_000_000, unknownCount: 0 };
  const p = createLiveProvider({ call: async (cap) => (calls.push(cap), answer) }, maps, createTestClock());
  const u = (await p.get('phone.usage', {})) as import('./types.ts').Usage;
  assert.deepEqual(calls, ['engine.spend.by_space']);
  assert.equal(u.spent, '$386');
  assert.equal(u.spentFor, 'this month');
  assert.deepEqual(u.spentBy, [['Book 10 demo calls', '$212'], ['New site', '$64'], ['No project', '$5']]);
  assert.equal(u.supervision, undefined);
  assert.equal(u.deep, undefined);
  const z = createLiveProvider({ call: async () => ({ totalMicros: 0, byProject: [], noProjectMicros: 0, unknownCount: 0 }) }, maps, createTestClock());
  const zu = (await z.get('phone.usage', {})) as import('./types.ts').Usage;
  assert.equal(zu.spent, undefined);
  assert.deepEqual(zu.spentBy, []);
});
