// Sending from a phone screen: where the words go, and that they are never lost. Also who is who, in a live Space's ids.
import assert from 'node:assert/strict';
import test from 'node:test';
import { openHit, sendWords } from './send.ts';
import { viewThread } from './threads.ts';
import type { Thread } from './types.ts';
import type { SurfaceCtx } from '../surface.ts';

function host(view: string, id: string, over: Record<string, unknown> = {}) {
  const acts: Array<{ name: string; input: unknown }> = [];
  const opened: unknown[] = [];
  const failed: Array<{ text: string; why: string }> = [];
  const answers: Record<string, unknown> = { 'phone.accounts': { count: 1 }, 'phone.assistant': { agentId: 'agt_a' }, 'phone.chatStart': { threadId: 'thr_1' }, 'phone.chatMain': { threadId: 'thr_1' }, 'phone.newThread': { id: 'thr_2' }, 'phone.say': { ok: true }, 'phone.homeSay': { sent: true, reason: '', agentId: 'agt_a', name: 'Mira', threadId: 'thr_1' }, ...over };
  const answer = async (name: string): Promise<unknown> => {
    const a = answers[name];
    if (a instanceof Error) throw a;
    return a;
  };
  const ctx = { id, now: () => 1, onOpen: (t: unknown) => opened.push(t), data: { get: answer, act: (name: string, input: unknown) => (acts.push({ name, input }), answer(name)) } } as unknown as SurfaceCtx;
  return { h: { ctx: () => ctx, view: () => view, failed: (text: string, why: string) => void failed.push({ text, why }) }, acts, opened, failed };
}

test('words typed on Home are said to your Assistant as a new question, and that chat opens', async () => {
  const w = host('home', '');
  await sendWords(w.h, 'Book the room');
  assert.deepEqual(w.acts.map((a) => a.name), ['phone.chatMain', 'phone.homeSay']);
  const { key, ...words } = w.acts[1]!.input as { key: string };
  assert.match(key, /^[0-9a-f]{32}$/);
  assert.deepEqual(words, { text: 'Book the room' });
  assert.deepEqual(w.opened, [{ kind: 'thread', id: 'c:thr_1' }]);
  assert.deepEqual(w.failed, []);
});

test('when the server says nobody can answer, the words are kept and the person is told why', async () => {
  const w = host('home', '', { 'phone.homeSay': { sent: false, reason: 'no_account', agentId: '', name: '', threadId: '' } });
  await sendWords(w.h, 'Book the room');
  assert.deepEqual(w.failed.map((f) => [f.text, f.why]), [['Book the room', 'No AI account is set up, so nobody can answer yet.']]);
  assert.deepEqual(w.opened, []);
});

test('with no AI account the words are kept and the person is told why', async () => {
  const w = host('home', '', { 'phone.accounts': { count: 0 } });
  await sendWords(w.h, 'Book the room');
  assert.equal(w.acts.length, 0);
  assert.equal(w.failed[0]!.text, 'Book the room');
  assert.match(w.failed[0]!.why, /No AI account is set up/);
});

test('words typed on a project page start a chat in that project', async () => {
  const w = host('project', 'gol_1');
  await sendWords(w.h, 'Hello');
  assert.deepEqual(w.acts.map((a) => a.name), ['phone.newThread', 'phone.say']);
  assert.deepEqual(w.opened, [{ kind: 'thread', id: 'gol_1:thr_2' }]);
});

test('a send that failed because the sign-in ran out says the same plain words as on the computer', async () => {
  const w = host('thread', 'gol_1:thr_2', { 'phone.say': Object.assign(new Error('x'), { code: 'auth.unauthenticated', sentence: 'auth.unauthenticated' }) });
  await sendWords(w.h, 'Hello');
  assert.deepEqual(w.failed, [{ text: 'Hello', why: 'You are signed out. Sign in again to go on.' }]);
});

test('a slow server says it took too long, not that the connection failed', async () => {
  const w = host('thread', 'gol_1:thr_2', { 'phone.say': Object.assign(new Error('x'), { code: 'timeout.deadline', sentence: 'The call took longer than its deadline.' }) });
  await sendWords(w.h, 'Hello');
  assert.deepEqual(w.failed, [{ text: 'Hello', why: 'That took too long and stopped. Try again.' }]);
});

test('a send that fails in a chat keeps the words and says why', async () => {
  const w = host('thread', 'gol_1:thr_2', { 'phone.say': Object.assign(new Error('x'), { sentence: 'Couldn’t reach Vyre.' }) });
  await sendWords(w.h, 'Hello');
  assert.deepEqual(w.failed, [{ text: 'Hello', why: 'Couldn’t reach Vyre.' }]);
});

test('your own messages are yours, others have names, and no code is shown', () => {
  const t: Thread = { project: { id: 'gol_1', n: 'Demo calls' }, thread: { id: 'thr_1', n: 'Call list', who: ['agt_q'], line: '', at: '', st: 'active', q: '', asks: [], live: null, only: null }, messages: [{ k: 'm', by: 'usr_me', at: '', t: 'mine' }, { k: 'm', by: 'agt_q', at: '', t: 'theirs' }, { k: 'm', by: 'usr_gone', at: '', t: 'old' }] };
  const html = viewThread(t, {}, '', { me: 'usr_me', names: { agt_q: 'Quill' } });
  assert.match(html, /class="ms me"><div class="ms-t">mine/);
  assert.match(html, /<b>Quill<\/b>/);
  assert.match(html, /<b>Someone<\/b>/);
  assert.match(html, /placeholder="Message the team"/);
  assert.doesNotMatch(html.replace(/data-[a-z]+="[^"]*"/g, ''), /(usr|agt|gol)_/);
});

test('a message about a drafted goal has a button that opens the goal, others have none', () => {
  const t: Thread = { project: { id: 'prj_1', n: 'Demo calls' }, thread: { id: 'thr_1', n: 'Plan', who: ['agt_q'], line: '', at: '', st: 'active', q: '', asks: [], live: null, only: null }, messages: [{ k: 'm', by: 'agt_q', at: '', t: 'I wrote the plan.', goal: 'gol_9' }, { k: 'm', by: 'agt_q', at: '', t: 'Anything else?' }] };
  assert.deepEqual(viewThread(t, {}, '').match(/<button[^>]*data-a="goal"[^>]*>[^<]*/g), ['<button class="hb-b" data-a="goal" data-id="gol_9">Open goal']);
});

test('an agent in search opens your main chat with them, a person their chat with you', async () => {
  const agent = host('find', '');
  await openHit(agent.h, { kind: 'agent', id: 'agt_a' });
  assert.deepEqual(agent.acts, [{ name: 'phone.chatMain', input: { agentId: 'agt_a' } }]);
  assert.deepEqual(agent.opened, [{ kind: 'chat', id: 'thr_1' }]);
  const person = host('find', '');
  await openHit(person.h, { kind: 'person', id: 'usr_b' });
  assert.deepEqual(person.acts.map((a) => a.name), ['phone.chatStart']);
});

test('a waiting task in search opens its question; any other opens its own page', async () => {
  const waits = host('find', '', { 'phone.asks': { asks: [{ id: 't1' }] } });
  await openHit(waits.h, { kind: 'goal', id: 't1' });
  assert.deepEqual(waits.opened, [{ kind: 'ask', id: 't1' }]);
  const other = host('find', '', { 'phone.asks': { asks: [] } });
  await openHit(other.h, { kind: 'goal', id: 't2' });
  assert.deepEqual([other.opened, other.failed], [[{ kind: 'goal', id: 't2' }], []]);
});

test('/feedback from the phone opens the sheet and is never said in the chat', async () => {
  const calls: string[] = [];
  const raised: unknown[] = [];
  const was = globalThis.dispatchEvent;
  globalThis.dispatchEvent = (e) => void raised.push((e as CustomEvent).detail) as never;
  try {
    const let_go: string[] = [];
    const data = { act: async (cap: string) => void calls.push(cap) };
    await sendWords({ ctx: () => ({ data }) as never, view: () => 'home', failed: () => assert.fail('it failed'), arrived: (w: string) => void let_go.push(w) } as never, '/feedback the list jumps');
    assert.deepEqual({ calls, raised, let_go }, { calls: [], raised: [{ note: 'the list jumps' }], let_go: ['/feedback the list jumps'] });
  } finally {
    globalThis.dispatchEvent = was;
  }
});
