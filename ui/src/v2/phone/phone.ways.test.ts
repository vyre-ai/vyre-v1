// A reply that waits or failed keeps its way out on a phone, as on a computer (ticket 570).
import assert from 'node:assert/strict';
import test from 'node:test';
import { createLiveProvider } from '../provider/index.ts';
import { createTestClock } from '../clock.ts';
import { msgOf, maps } from './live.ts';
import { viewThread } from './threads.ts';
import { makeClick, type Host } from './click.ts';
import type { Message } from '../room/types.ts';
import type { Thread } from './types.ts';

const thread = (messages: Thread['messages']): Thread => ({ project: { id: 'g1', n: 'Demo calls' }, thread: { id: 'th1', n: 'Call list', who: ['mira'], line: '', at: '', st: 'active', q: '', asks: [], live: null, only: null }, messages });
const html = (m: unknown): string => viewThread(thread([msgOf(m as Message)]), {}, '');
const line = (key: string, label: string): unknown => ({ k: 'line', id: 'b1', text: 'Stopped here.', wait: { key, label } });

test('a waiting line keeps its button', () => {
  assert.match(html(line('continue_turn:trn_1', 'Continue')), /Stopped here\.[\s\S]*<button[^>]*data-a="wait"[^>]*data-key="continue_turn:trn_1"[^>]*>Continue</);
});

test('a failed reply keeps its own ways out and its sign in button', () => {
  const h = html({ k: 'fail', text: 'No computer can run this.', ways: [{ key: 'run_on_server', label: 'Run on the server', turn: 'trn_1' }], go: { key: 'sign_in', label: 'Sign in', at: 'a1' } });
  assert.match(h, /data-a="way"[^>]*data-key="run_on_server"[^>]*data-turn="trn_1"[^>]*>Run on the server</);
  assert.match(h, /data-a="acct-go"[^>]*data-to="ai"[^>]*>Sign in</);
});

const press = async (dataset: Record<string, string>): Promise<{ acts: string[]; opened: unknown[] }> => {
  const acts: string[] = [];
  const opened: unknown[] = [];
  const data = { act: async (n: string, i: unknown) => (acts.push(`${n} ${JSON.stringify(i)}`), {}), get: async () => thread([]) };
  const b = { dataset, setAttribute: () => undefined, remove: () => undefined };
  const h = { el: { contains: () => true }, ctx: () => ({ id: 'g1:th1', data, onOpen: (o: unknown) => opened.push(o), later: () => () => undefined }), D: {}, u: { note: '', open: {} }, undoCancel: {}, render: () => undefined, view: () => 'thread' } as unknown as Host;
  makeClick(h)({ target: { closest: () => b } } as unknown as MouseEvent);
  for (let i = 0; i < 20; i++) await Promise.resolve();
  return { acts, opened };
};

test('each button does what it says', async () => {
  assert.deepEqual((await press({ a: 'wait', key: 'continue_turn:trn_1' })).acts, ['phone.retry {"turn":"trn_1"}']);
  assert.deepEqual((await press({ a: 'wait', key: 'undo_trash:f1,f2' })).acts, ['phone.untrash {"file":"f1"}', 'phone.untrash {"file":"f2"}']);
  assert.deepEqual((await press({ a: 'wait', key: 'run_on_server' })).acts, ['phone.run_on_server {"thread":"th1"}']);
  assert.deepEqual((await press({ a: 'wait', key: 'unlock_vault' })).opened, [{ kind: 'vault' }]);
  assert.deepEqual((await press({ a: 'way', key: 'run_on_server', turn: 'trn_1' })).acts, ['phone.run_on_server {"thread":"th1"}', 'phone.retry {"turn":"trn_1"}']);
});

test('the phone calls reach the engine', async () => {
  const calls: string[] = [];
  const p = createLiveProvider({ call: async (cap: string) => (calls.push(cap), {}) }, maps, createTestClock());
  await p.act('phone.run_on_server', { thread: 'th1' });
  await p.act('phone.run_here', { thread: 'th1' });
  await p.act('phone.untrash', { file: 'f1' });
  assert.deepEqual(calls, ['engine.placement.set', 'engine.placement.set', 'files.restore']);
});
