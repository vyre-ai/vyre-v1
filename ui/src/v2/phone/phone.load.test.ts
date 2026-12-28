// On a slow line the chats and a chat start their reads together instead of waiting for one another in turn.
import assert from 'node:assert/strict';
import test from 'node:test';
import { emptyData, loadScreen } from './screens.ts';
import type { SurfaceCtx } from '../surface.ts';

type Pending = { q: string; answer(v: unknown): void };

const source = () => {
  const asked: string[] = [];
  const held: Pending[] = [];
  const data = {
    get: (q: string): Promise<unknown> => {
      if (q.startsWith('session.')) {
        if (q === 'session.principals') return Promise.resolve([]);
        return Promise.resolve({ id: 'usr_1', name: q === 'session.space' ? 'Northwind' : 'Ana' });
      }
      asked.push(q);
      return new Promise((resolve) => held.push({ q, answer: resolve }));
    },
    watch: () => () => undefined,
    act: async () => ({}),
  };
  return { asked, held, data };
};

const flush = async (): Promise<void> => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

const run = (view: string, id: string, data: unknown) => {
  const D = emptyData();
  const ctx = { id, data, now: () => 0, onOpen: () => undefined, onAction: () => undefined, theme: 'light' } as unknown as SurfaceCtx;
  const env = { D, u: {}, ctx: () => ctx, tokens: () => [], setOff: () => undefined, render: () => undefined, shut: () => undefined } as unknown as Parameters<typeof loadScreen>[1];
  return { D, done: loadScreen(view, env) };
};

const answer = (held: Pending[], q: string, v: unknown): void => {
  const i = held.findIndex((h) => h.q === q);
  assert.ok(i >= 0, `${q} was asked (asked: ${held.map((h) => h.q).join(', ')})`);
  held.splice(i, 1)[0]!.answer(v);
};

test('a list of chats asks for the project and Home together, and reads the list while Home is still out', async () => {
  const s = source();
  const { D, done } = run('threads', 'calls', s.data);
  await flush();
  assert.ok(s.asked.includes('phone.goal'), 'the project is asked');
  assert.ok(s.asked.includes('phone.home'), 'Home is asked at the same time, not after');
  answer(s.held, 'phone.goal', null);
  await flush();
  assert.ok(s.asked.includes('phone.threads'), 'the list is read without waiting for Home');
  answer(s.held, 'phone.home', { cards: [{ id: 'calls', n: 'Calls' }], needs: 0, messages: 0, placeholder: 'Ask' });
  answer(s.held, 'phone.threads', { project: { id: 'calls', n: 'calls' }, threads: [] });
  await done;
  assert.equal(D.threads?.project.n, 'Calls');
});

test('a chat asks for the project, Home and the chat together, and reads the list while they are still out', async () => {
  const s = source();
  const { D, done } = run('thread', 'calls:v3', s.data);
  await flush();
  assert.ok(s.asked.includes('phone.goal'), 'the project is asked');
  assert.ok(s.asked.includes('phone.home'), 'Home is asked at the same time');
  assert.ok(s.asked.includes('phone.thread'), 'the chat is read at the same time, not after its name');
  answer(s.held, 'phone.goal', null);
  await flush();
  assert.ok(s.asked.includes('phone.threads'), 'the list is read while Home and the chat are still out');
  answer(s.held, 'phone.home', { cards: [{ id: 'calls', n: 'Calls' }], needs: 0, messages: 0, placeholder: 'Ask' });
  answer(s.held, 'phone.threads', { project: { id: 'calls', n: 'calls' }, threads: [] });
  answer(s.held, 'phone.thread', { project: { id: 'calls', n: 'calls' }, thread: { id: 'v3', n: '', who: [], line: '', at: '', st: 'active', q: '', asks: [], live: null, only: null }, messages: [] });
  await flush();
  answer(s.held, 'phone.pause', null);
  await done;
  assert.equal(D.thread?.thread.id, 'v3');
  assert.equal(D.thread?.project.n, 'Calls');
});


test("a project given by a plain id reads its chats together with the project check", async () => {
  const s = source();
  const { D, done } = run("threads", "inv", s.data);
  await flush();
  assert.ok(s.asked.includes("phone.goal"), "the id is checked for being a goal");
  assert.ok(s.asked.includes("phone.threads"), "the chats are read at the same time, not after the check");
  answer(s.held, "phone.goal", {});
  answer(s.held, "phone.threads", { project: { id: "inv", n: "inv" }, threads: [] });
  answer(s.held, "phone.home", { cards: [{ id: "inv", n: "Invoices" }], needs: 0, messages: 0, placeholder: "Ask" });
  await done;
  assert.equal(s.asked.filter((q) => q === "phone.threads").length, 1, "the chat list is asked once");
  assert.equal(D.threads?.project.n, "Invoices");
});

test("a goal reads its project chats once the goal names its project", async () => {
  const s = source();
  const { D, done } = run("threads", "gol_1", s.data);
  await flush();
  answer(s.held, "phone.goal", { projectId: "prj_1" });
  await flush();
  assert.ok(s.asked.includes("phone.projectThreads"), "the project chats are read, not the plain list");
  answer(s.held, "phone.projectThreads", { project: { id: "gol_1", n: "gol_1" }, threads: [] });
  answer(s.held, "phone.home", { cards: [{ id: "gol_1", projectId: "prj_1", n: "Launch" }], needs: 0, messages: 0, placeholder: "Ask" });
  await done;
  assert.equal(D.threads?.project.n, "Launch");
});
