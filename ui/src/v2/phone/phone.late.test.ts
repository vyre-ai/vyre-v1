// A slow connection on the phone: an answer that comes after the person went on moves them nowhere and writes over nothing they opened since.
import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { closeBrowser, openSurface } from '../harness/browser.ts';
import { makeClick, type Host } from './click.ts';
import { emptyData } from './screens.ts';
import { openHit, openNewChat, sendWords } from './send.ts';
import type { SurfaceCtx } from '../surface.ts';

after(closeBrowser);

const settle = (): Promise<unknown> => new Promise((r) => setTimeout(r, 5));

/** Presses on a screen of the phone, where every read and action waits until it is let go. */
function hand(at: { view: string; id: string }, answers: Record<string, unknown> = {}) {
  const held: Array<{ name: string; go: () => void }> = [];
  const ask = (name: string): Promise<unknown> => new Promise((r) => held.push({ name, go: () => r(answers[name] ?? null) }));
  const arrive = async (name: string): Promise<void> => {
    const i = held.findIndex((x) => x.name === name);
    assert.ok(i >= 0, `${name} was asked for`);
    held.splice(i, 1)[0]!.go();
    await settle();
  };
  const opened: unknown[] = [];
  const watched: string[] = [];
  const D = emptyData();
  const u = { note: '', ask: { id: '', notes: {}, pick: {} }, mail: { channel: 'mail', open: '', aopen: '', filter: '', more: false }, door: { id: '', note: '' }, menu: null as unknown };
  const data = { get: ask, act: ask, watch: (q: string) => (watched.push(q), () => void watched.splice(watched.indexOf(q), 1)) };
  let off = (): void => undefined;
  const h = {
    el: { contains: () => true },
    ctx: () => ({ id: at.id, data, now: () => 1, later: () => () => undefined, onOpen: (t: unknown) => void opened.push(t), onAction: () => undefined }),
    D,
    u,
    undoCancel: {},
    render: () => undefined,
    view: () => at.view,
    reloadAsks: async () => undefined,
    staying: () => () => true,
    off: () => off(),
    setOff: (f: () => void) => (off = f),
  } as unknown as Host;
  const click = makeClick(h);
  const press = (a: string, more: Record<string, string> = {}): void => {
    const b = { dataset: { a, ...more }, setAttribute: () => undefined, removeAttribute: () => undefined };
    click({ target: { closest: () => b } } as unknown as MouseEvent);
  };
  return { press, arrive, held, opened, watched, D, u };
}

test('an agent or a person in search opens at once the screen that says the chat is on its way', () => {
  for (const kind of ['agent', 'person']) {
    const w = hand({ view: 'find', id: '' });
    w.D.find = { q: '', groups: [{ kind: 'People', items: [{ t: 'Mira', r: '', open: { kind, id: 'x_1' } }] }] } as never;
    w.press('fopen', { n: '0' });
    assert.deepEqual(w.opened, [{ kind, id: 'x_1' }]);
    assert.equal(w.held.length, 0, 'nothing is waited for on the search page');
  }
});

test('a question, a new chat or a sent sentence that is ready after the person went on opens nothing', async () => {
  type H = Parameters<typeof openHit>[0];
  const runs = [(h: H) => openHit(h, { kind: 'goal', id: 't1' }), (h: H) => openNewChat(h, 'prj_1'), (h: H) => sendWords(h, 'Book the room')];
  for (const run of runs) {
    const opened: unknown[] = [];
    const said: string[] = [];
    const answers: Record<string, unknown> = { 'phone.asks': { asks: [{ id: 't1' }] }, 'phone.accounts': { count: 1 }, 'phone.assistant': { agentId: 'a' }, 'phone.chatMain': { threadId: 'th' }, 'phone.newThread': { id: 'th' }, 'phone.say': { ok: true }, 'phone.homeSay': { sent: true, reason: '', agentId: 'a', name: 'Mira', threadId: 'th' } };
    const get = async (n: string): Promise<unknown> => answers[n] ?? null;
    const ctx = { id: '', now: () => 1, onOpen: (t: unknown) => opened.push(t), data: { get, act: get } } as unknown as SurfaceCtx;
    let here = true;
    const h: H = { ctx: () => ctx, view: () => 'home', still: () => here, failed: (_w, why) => void said.push(why) };
    await run(h);
    assert.equal(opened.length, 1, 'it opens while they wait for it');
    here = false;
    await run(h);
    assert.equal(opened.length, 1);
    assert.deepEqual(said, []);
  }
});

test('while a chat is being found the talk screen says so, and Back cancels the open even if the answer arrives later', async () => {
  const s = await openSurface('phone', { view: 'find', size: { width: 390, height: 844 } });
  try {
    await s.page.evaluate(`(() => {
      const p = window.__v2.provider, real = p.act.bind(p);
      window.__held = [];
      p.act = (n, i) => n === 'phone.chatMain' ? new Promise((ok) => window.__held.push(() => ok(real(n, i)))) : real(n, i);
    })()`);
    await s.page.evaluate(`window.__v2.surface.update({ view: 'talk', id: 'agent:agt_mira' })`);
    await s.waitFor('.tl3 [role=status]');
    assert.equal(await s.text('.tl3 [role=status]'), 'Opening the chat...');
    assert.equal(await s.page.evaluate<number>('window.__held.length'), 1);
    await s.click('.at-top [data-a=back]');
    await s.page.evaluate(`(() => { window.__held[0](); return new Promise((r) => { let n = 0; const f = () => { if (++n < 20) queueMicrotask(f); else r(0); }; queueMicrotask(f); }); })()`);
    assert.deepEqual((await s.events()).flatMap((e) => (e.open ? [e.open] : [])), [{ kind: 'back' }]);
    assert.deepEqual(s.errors(), []);
  } finally { await s.close(); }
});

test('the plus on a project, then Home: the new chat does not open over Home', async () => {
  const s = await openSurface('phone', { view: 'threads', id: 'calls', start: ['list'], size: { width: 390, height: 844 } });
  await s.waitFor('[data-a=newthread]');
  await s.page.evaluate(`(() => { const p = window.__v2.provider; const act = p.act.bind(p); p.act = (n, i) => n === 'phone.newThread' ? new Promise((r) => { window.__go = () => r(act(n, i)); }) : act(n, i); })()`);
  await s.click('[data-a=newthread]');
  await s.page.waitForFunction(() => '__go' in globalThis);
  await s.page.evaluate(`window.__v2.surface.update({ view: 'home', id: '' })`);
  await s.page.evaluate(`(window.__go(), new Promise((r) => setTimeout(r, 100)))`);
  assert.deepEqual((await s.events()).filter((e) => e.open), []);
  await s.page.close();
});

test('a live update still lands on the screen after something was opened from it', async () => {
  const s = await openSurface('phone', { view: 'lock', size: { width: 390, height: 844 } });
  try {
    await s.waitFor('[data-a=lkopen]');
    await s.click('[data-a=lkopen]');
    await s.click('[data-a=lkok]');
    await s.waitFor('.lkn');
    assert.match((await s.page.locator('.lkn').allInnerTexts()).join('|'), /Allowed: Send version 3/);
    assert.equal(await s.page.locator('.lkg').count(), 0);
    assert.deepEqual(s.errors(), []);
  } finally { await s.close(); }
});

test('Mail pressed again while Texts is still read: the late texts are not shown under Mail', async () => {
  const w = hand({ view: 'mail', id: '' }, { 'phone.texts': { name: 'texts' }, 'phone.mail': { name: 'mail' } });
  w.press('mtab', { k: 'texts' });
  w.press('mtab', { k: 'mail' });
  await w.arrive('phone.mail');
  await w.arrive('phone.texts');
  assert.deepEqual(w.D.mail, { name: 'mail' });
  assert.deepEqual(w.watched, ['phone.mail']);
});

test('of two pages in front of the app, the one pressed last is shown', async () => {
  const w = hand({ view: 'door', id: '' }, { 'phone.door': { id: 'late' } });
  w.press('doorlink', { to: 'out' });
  w.press('doorlink', { to: 'gone' });
  w.D.door = { id: 'gone' } as never;
  await w.arrive('phone.door'); // the first one asked for
  assert.deepEqual(w.D.door, { id: 'gone' });
});

test('an answer that lands late leaves the question opened since on screen', async () => {
  const w = hand({ view: 'ask', id: 't1' }, { 'phone.approve': { done: 'Sent.' } });
  w.D.asks = { total: 2, asks: [{ id: 't1', kind: 'approve', ch: [] }, { id: 't2', kind: 'approve', ch: [] }] } as never;
  w.u.ask.id = 't1';
  w.press('approve', { id: 't1' });
  w.u.ask.id = 't2'; // Back, and the other question from Home
  await w.arrive('phone.approve');
  assert.equal(w.u.ask.id, 't2');
});

test('a chat renamed slowly does not give its name to the chat opened since', async () => {
  const w = hand({ view: 'thread', id: 'c:th1' });
  w.u.menu = { at: 'c:th1', facts: { threadId: 'th1', name: 'One', people: [] }, step: 'rename', text: 'New name', err: '', busy: false };
  w.D.thread = { thread: { id: 'th1', n: 'One' } } as never;
  w.press('cmsave');
  w.D.thread = { thread: { id: 'th2', n: 'Two' } } as never;
  await w.arrive(w.held[0]!.name);
  assert.equal(w.D.thread!.thread.n, 'Two');
});

test('a chat pressed twice on a slow line still opens when its answer comes', async () => {
  const s = await openSurface('phone', { view: 'threads', id: 'calls', start: ['list'], size: { width: 390, height: 844 } });
  try {
    await s.waitFor('[data-a=thread][data-id="calls:v3"]');
    await s.page.evaluate(`(() => {
      const p = window.__v2.provider, real = p.get.bind(p);
      window.__held = [];
      p.get = (n, i) => n === 'phone.thread' ? new Promise((ok, no) => window.__held.push(() => real(n, i).then(ok, no))) : real(n, i);
    })()`);
    // the page it was pressed on stays until the answer comes, so it can be pressed again
    const press = `document.querySelector('[data-a=thread][data-id="calls:v3"]').click();`;
    await s.page.evaluate(press + `window.__v2.surface.update({ view: 'thread', id: 'calls:v3', start: [] });`);
    await s.page.waitForFunction(() => (globalThis as unknown as { __held: unknown[] }).__held.length > 0);
    await s.page.evaluate(press); // the same chat again: the app has nothing new to tell the screen
    await s.page.evaluate(`(() => { const p = window.__held; const go = () => { for (const f of p.splice(0)) f(); window.__v2.clock.advance(1); }; go(); window.__go = setInterval(go, 10); })()`);
    await s.page.waitForFunction(() => !!document.querySelector('.thr .chat .ms'), undefined, { timeout: 3000 });
    assert.deepEqual(s.errors(), []);
  } finally { await s.close(); }
});
