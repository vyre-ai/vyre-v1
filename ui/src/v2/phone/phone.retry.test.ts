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
  let draws = 0; // the first draw is the press itself, the next one has what the server said
  await new Promise<void>((done) => {
    const h = { el: { contains: () => true }, ctx: () => ({ id: 'g1:th1', data, later: () => () => undefined }), D, u: { note: '', open: {} }, undoCancel: {}, render: () => void (++draws > 1 && done()), view: () => 'thread' } as unknown as Host;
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
  let draws = 0; // the first draw is the press itself, the next one has what the server said
  await new Promise<void>((done) => {
    const h = { el: { contains: () => true }, ctx: () => ({ id: 'g1:th1', data, later: () => () => undefined }), D, u: { note: '', open: {} }, undoCancel: {}, render: () => void (++draws > 1 && done()), view: () => 'thread' } as unknown as Host;
    makeClick(h)({ target: { closest: () => b } } as unknown as MouseEvent);
  });
  assert.deepEqual(D.thread, thread([]));
});

test('after a press the card says it is trying again, and offers no second press', () => {
  const t = thread([{ k: 'fail', t: 'That reply did not finish.', why: 'The model was busy.', turn: 'trn_1' }]);
  const html = viewThread(t, { rtrn_1: true }, '');
  assert.match(html, /role="status"[^>]*><span class="fl-t">Trying again</);
  assert.doesNotMatch(html, /data-a="retry"|The model was busy/);
  // the next try failed too: it is a new turn, so its card says why again
  assert.match(viewThread(thread([{ k: 'fail', t: 'That reply did not finish.', turn: 'trn_2' }]), { rtrn_1: true }, ''), /data-turn="trn_2"/);
});

const pressRetry = async (act: () => Promise<unknown>) => {
  const u = { note: '', open: {} as Record<string, boolean> };
  const drawn: boolean[] = [];
  const timers: Array<() => void> = [];
  const b = { dataset: { a: 'retry', turn: 'trn_1' }, setAttribute: () => undefined };
  const data = { act, get: async () => thread([]) };
  const h = { el: { contains: () => true }, ctx: () => ({ id: 'g1:th1', data, later: (_ms: number, fn: () => void) => (timers.push(fn), () => undefined) }), D: {}, u, undoCancel: {}, render: () => void drawn.push(u.open['rtrn_1'] === true), view: () => 'thread' } as unknown as Host;
  makeClick(h)({ target: { closest: () => b } } as unknown as MouseEvent);
  await new Promise((r) => setImmediate(r));
  return { u, drawn, timers };
};

test('the card changes at once on the press, and the button comes back when nothing starts', async () => {
  const { u, drawn, timers } = await pressRetry(async () => ({ ok: true }));
  assert.equal(drawn[0], true);
  assert.equal(timers.length, 1);
  timers[0]!();
  assert.equal(u.open['rtrn_1'], false);
});

test('a refused Try again gives the button back and says why', async () => {
  const { u } = await pressRetry(() => Promise.reject(Object.assign(new Error('no'), { sentence: 'You cannot do that here.' })));
  assert.equal(u.open['rtrn_1'], false);
  assert.equal(u.note, 'You cannot do that here.');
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

test('while the agent is at work under its newest failure, after a reload or a long try, the card says it is trying again', () => {
  const fail = { k: 'fail' as const, by: 'mira', t: 'That reply did not finish.', turn: 'trn_1' };
  assert.match(viewThread(thread([fail]), { 'atwork:mira': true }, ''), /Trying again</);
  assert.doesNotMatch(viewThread(thread([fail]), { 'atwork:mira': true }, ''), /data-a="retry"/);
  // another agent at work, or a message after the failure: the card keeps its button
  assert.match(viewThread(thread([fail]), { 'atwork:otto': true }, ''), /data-a="retry"/);
  assert.match(viewThread(thread([fail, { k: 'note', t: 'Later.' }]), { 'atwork:mira': true }, ''), /data-a="retry"/);
});

test("Try now and Continue still name the turn after the card is drawn again", async () => {
  const sent: unknown[] = [];
  const b = { dataset: { a: "wait", key: "continue_turn:trn_9" } as Record<string, string>, setAttribute: () => undefined };
  // drawing the screen again puts the button back as it is written, as the phone does on the real page
  const render = () => void (b.dataset = { a: "wait", key: "continue_turn:trn_9" });
  const data = { act: async (_name: string, input: unknown) => (sent.push(input), { ok: true }), get: async () => thread([]) };
  const h = { el: { contains: () => true }, ctx: () => ({ id: "g1:th1", data, later: () => () => undefined }), D: {}, u: { note: "", open: {} }, undoCancel: {}, render, view: () => "thread" } as unknown as Host;
  makeClick(h)({ target: { closest: () => b } } as unknown as MouseEvent);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(sent, [{ turn: "trn_9" }]);
});
