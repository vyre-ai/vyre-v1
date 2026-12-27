// On a phone too: calling an agent that is not in the chat puts one line with Add under your message. Nobody is added without the press.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createLiveProvider } from '../provider/index.ts';
import { createTestClock } from '../clock.ts';
import { maps, msgOf } from './live.ts';
import { viewThread } from './threads.ts';
import { emptyData, loadScreen } from './screens.ts';
import { makeClick, type Host } from './click.ts';
import type { Thread } from './types.ts';

const said = { k: 'm' as const, id: 'm1', by: 'usr_anna', at: '', t: 'look', calls: ['agt_clara'] };

async function open(o: { manages?: boolean; here?: string[]; unknown?: boolean; project?: { id: string; mayAdd: boolean } } = {}) {
  const writes: Array<{ name: string; input: unknown }> = [];
  const here = o.here ?? [];
  const get = async (name: string): Promise<unknown> => {
    if (name === 'session.me') return { id: 'usr_anna', name: 'Anna Reyes' };
    if (name === 'session.principals') return [{ id: 'agt_clara', name: 'Clara' }];
    if (name === 'phone.thread') return { project: { id: 'c', n: 'c' }, thread: { id: 'th1', n: 'general', who: [], line: '', at: '', st: 'active', q: '', asks: [], live: null, only: null }, messages: [said] } satisfies Thread;
    if (name === 'room.here') return { agents: [...here], channel: 'ch_1' };
    if (name === 'room.channel_project') return o.project ?? null;
    if (name === 'room.may_add') {
      if (o.unknown) throw new Error('permission.role_lacks_permission');
      return o.manages !== false;
    }
    return null;
  };
  // marking the open chat as read adds nobody: it is not one of the writes this file is about
  const act = async (name: string, input: unknown): Promise<unknown> => (name === 'room.seen' ? {} : (writes.push({ name, input }), here.push('agt_clara'), {}));
  const data = { get, act, watch: () => () => {} };
  const D = emptyData();
  const ctx = { id: 'c:th1', data, now: () => 0 };
  let drawn = () => {};
  const u = { note: '', open: {}, draft: '' };
  await loadScreen('thread', { D, u, ctx: () => ctx, tokens: () => [], setOff: () => {}, render: () => drawn() } as unknown as Parameters<typeof loadScreen>[1]);
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
  const page = (): string => viewThread(D.thread!, {}, '', D.people);
  const press = async (): Promise<void> => {
    const b = { dataset: { a: 'addabsent' }, setAttribute: () => undefined };
    await new Promise<void>((done) => {
      drawn = done;
      const h = { el: { contains: () => true }, ctx: () => ctx, D, u, undoCancel: {}, render: done, view: () => 'thread' } as unknown as Host;
      makeClick(h)({ target: { closest: () => b } } as unknown as MouseEvent);
    });
  };
  return { page, press, writes };
}

test('a message of yours keeps who it called', () => {
  const m = msgOf({ k: 'm', id: 'm1', by: 'usr_anna', text: 'look', calls: ['agt_clara'] } as unknown as Parameters<typeof msgOf>[0]);
  assert.deepEqual(m.k === 'm' ? [m.id, m.calls] : null, ['m1', ['agt_clara']]);
});

test('the line under your message has Add, and Add adds the agent', async () => {
  const w = await open();
  assert.match(w.page(), /Clara isn&#39;t in this chat|Clara isn't in this chat/);
  assert.deepEqual(w.writes, []);
  await w.press();
  assert.deepEqual(w.writes, [
    { name: 'room.channel.agent.add', input: { channel: 'ch_1', agent: 'agt_clara' } },
    { name: 'room.ask', input: { thread: 'th1', message: 'm1', agent: 'agt_clara', name: 'Clara', me: 'usr_anna' } },
  ]);
  assert.doesNotMatch(w.page(), /in this chat/);
});

test('in a project’s chat Add puts the agent on the project, and then it is asked to answer', async () => {
  const w = await open({ project: { id: 'prj_1', mayAdd: true } });
  assert.match(w.page(), /in this project/);
  await w.press();
  assert.deepEqual(w.writes[0], { name: 'room.project.agent.add', input: { project: 'prj_1', agent: 'agt_clara' } });
  assert.deepEqual(w.writes.slice(1).map((x) => x.name), ['room.ask']);
});

test('who may not change the people of the project gets no Add there', async () => {
  const w = await open({ project: { id: 'prj_1', mayAdd: false }, manages: true });
  assert.match(w.page(), /in this project/);
  assert.doesNotMatch(w.page(), /addabsent/);
});

test('someone who may not add people gets the line without Add', async () => {
  const w = await open({ manages: false });
  assert.match(w.page(), /in this chat/);
  assert.doesNotMatch(w.page(), /addabsent/);
});

test('an agent who is here gets no line', async () => {
  assert.doesNotMatch((await open({ here: ['agt_clara'] })).page(), /in this chat/);
});

test('the phone asks the same things of the engine as a computer', () => {
  const live = createLiveProvider({ call: async () => ({}) }, maps, createTestClock());
  assert.ok(live);
  for (const name of ['room.here', 'room.may_add', 'room.channel_project']) assert.ok(maps.get?.[name], name);
  for (const name of ['room.agent.add', 'room.channel.agent.add', 'room.project.agent.add', 'room.ask']) assert.ok(maps.act?.[name], name);
});

test('when nobody can tell whether you may add, the line still shows, without Add', async () => {
  const w = await open({ unknown: true });
  assert.match(w.page(), /in this chat/);
  assert.doesNotMatch(w.page(), /addabsent/);
});
