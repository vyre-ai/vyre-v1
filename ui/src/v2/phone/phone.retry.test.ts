// An answer that failed, in a chat on a phone: the reason is there, and Try again where the engine says it can be tried again.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createLiveProvider } from '../provider/index.ts';
import { createTestClock } from '../clock.ts';
import { maps } from './live.ts';
import { viewThread, viewThreads } from './threads.ts';
import { emptyData, loadScreen } from './screens.ts';
import { makeClick, type Host } from './click.ts';
import type { Thread } from './types.ts';

const thread = (messages: Thread['messages']): Thread => ({ project: { id: 'g1', n: 'Demo calls' }, thread: { id: 'th1', n: 'Call list', who: ['mira'], line: '', at: '', st: 'active', q: '', asks: [], live: null, only: null }, messages });

test('a failed answer says why and offers Try again for that turn', () => {
  const html = viewThread(thread([{ k: 'fail', t: 'That reply did not finish.', why: 'The model was busy.', turn: 'trn_1' }]), {}, '');
  assert.match(html, /role="alert"/);
  assert.match(html, /That reply did not finish\./);
  assert.match(html, /The model was busy\./);
  assert.match(html, /<button[^>]*data-a="retry"[^>]*data-turn="trn_1"[^>]*>Try again</);
});

test('a failure the AI account can mend leads to the AI accounts', () => {
  const html = viewThread(thread([{ k: 'fail', t: 'Connect your AI to get replies.', ai: true, turn: 'trn_1' }]), {}, '');
  assert.match(html, /<button[^>]*data-a="acct-go"[^>]*data-to="ai"[^>]*>AI accounts</);
});

test('a failure that cannot be tried again has no button', () => {
  assert.doesNotMatch(viewThread(thread([{ k: 'fail', t: 'That reply did not finish.' }]), {}, ''), /data-a="retry"/);
});

test('Try again on a phone asks the engine to run that turn again', async () => {
  const calls: Array<{ cap: string; input: unknown }> = [];
  const call = async (cap: string, input: unknown): Promise<unknown> => (calls.push({ cap, input }), {});
  await createLiveProvider({ call }, maps, createTestClock()).act('phone.retry', { turn: 'trn_1' });
  assert.deepEqual(calls, [{ cap: 'engine.turn.retry', input: { turnId: 'trn_1' } }]);
});

test('pressing Try again retries that turn and reads the chat again', async () => {
  const seen: string[] = [];
  const data = {
    act: async (name: string, input: unknown) => (seen.push(`${name} ${JSON.stringify(input)}`), { ok: true }),
    get: async (name: string) => (seen.push(name), thread([])),
  };
  const b = { dataset: { a: 'retry', turn: 'trn_1' }, setAttribute: () => undefined };
  const D: { thread?: Thread } = {};
  await new Promise<void>((done) => {
    const h = { el: { contains: () => true }, ctx: () => ({ id: 'g1:th1', data }), D, u: { note: '' }, undoCancel: {}, render: done, view: () => 'thread' } as unknown as Host;
    makeClick(h)({ target: { closest: () => b } } as unknown as MouseEvent);
  });
  assert.deepEqual(seen, ['phone.retry {"turn":"trn_1"}', 'phone.thread']);
  assert.deepEqual(D.thread, thread([]));
});

test('the chat keeps its names after Try again, though the chat read again has only codes', async () => {
  const codes: Thread = { project: { id: 'g1', n: 'g1' }, thread: { id: 'th1', n: '', who: [], line: '', at: '', st: 'active', q: '', asks: [], live: null, only: null }, messages: [] };
  const data = { act: async () => ({ ok: true }), get: async () => codes };
  const b = { dataset: { a: 'retry', turn: 'trn_1' }, setAttribute: () => undefined };
  const D: { thread?: Thread } = { thread: thread([]) };
  await new Promise<void>((done) => {
    const h = { el: { contains: () => true }, ctx: () => ({ id: 'g1:th1', data }), D, u: { note: '' }, undoCancel: {}, render: done, view: () => 'thread' } as unknown as Host;
    makeClick(h)({ target: { closest: () => b } } as unknown as MouseEvent);
  });
  assert.deepEqual(D.thread, thread([]));
});

const openProject = async (record: () => Promise<unknown>): Promise<string> => {
  const D = emptyData();
  const get = async (name: string): Promise<unknown> => {
    if (name === 'phone.record') return record();
    if (name === 'phone.projectThreads') return { project: { id: 'prj_1', n: 'prj_1' }, threads: [] };
    return null;
  };
  const ctx = { id: 'prj_1', data: { get, watch: () => () => {} }, now: () => 0 };
  await loadScreen('threads', { D, u: {}, ctx: () => ctx, tokens: () => [], setOff: () => {}, render: () => {} } as unknown as Parameters<typeof loadScreen>[1]);
  return viewThreads(D.threads!, false, () => '');
};

test('a project with no chats shows its own name, not "not found"', async () => {
  const html = await openProject(async () => ({ name: 'New site' }));
  assert.match(html, /New site/);
  assert.doesNotMatch(html, /not found/);
  assert.match(html, /data-a="newthread"/);
});

test('a project that is not there still says it was not found', async () => {
  assert.match(await openProject(() => Promise.reject(new Error('no project'))), /This project was not found\./);
});

test("a chat in a project Home does not list still shows the project\x27s name", async () => {
  const D = emptyData();
  const thread = { project: { id: "prj_1", n: "prj_1" }, thread: { id: "th1", n: "", who: [], line: "", at: "", st: "active", q: "", asks: [], live: null, only: null }, messages: [] };
  const get = async (name: string): Promise<unknown> => {
    if (name === "phone.record") return { name: "New site" };
    if (name === "phone.thread") return thread;
    if (name === "phone.projectThreads") return { project: { id: "prj_1", n: "prj_1" }, threads: [] };
    return null;
  };
  const ctx = { id: "prj_1:th1", data: { get, watch: () => () => {} }, now: () => 0 };
  await loadScreen("thread", { D, u: {}, ctx: () => ctx, tokens: () => [], setOff: () => {}, render: () => {} } as unknown as Parameters<typeof loadScreen>[1]);
  assert.equal(D.thread?.project.n, "New site");
});
