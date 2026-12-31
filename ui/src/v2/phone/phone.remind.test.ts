// A reminder that goes off says so on whatever phone page is open. Live maps, a fake server, a real browser.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import type { Browser, Page } from 'playwright-core';

const here = path.dirname(fileURLToPath(import.meta.url));
let browser: Browser | null = null;
after(async () => {
  await browser?.close();
});

type Sent = Array<[string, unknown]>;
type W = typeof globalThis & { sent: Sent; opened: unknown[]; goOff(): void };

/** The phone over one waiting task of the person's own, whose reminder has gone off (or goes off when the test says). */
async function phone(view: string, gone: boolean, lost = false): Promise<Page> {
  const r = await build({
    stdin: { contents: `import { mount } from './index.ts'; import { maps } from './live.ts'; import { createLiveProvider } from '../provider/index.ts'; import { createTestClock } from '../clock.ts'; (globalThis as unknown as { __X: unknown }).__X = { mount, maps, createLiveProvider, createTestClock };`, resolveDir: here, loader: 'ts' },
    bundle: true,
    format: 'iife',
    write: false,
    platform: 'browser',
    target: 'es2022',
  });
  browser ??= await chromium.launch({ args: ['--no-sandbox', '--disable-gpu'] });
  const p = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const css = fs.readFileSync(path.join(here, '../tokens.css'), 'utf8') + fs.readFileSync(path.join(here, 'phone.css'), 'utf8');
  await p.setContent(`<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0}${css}</style></head><body><div id="host" style="width:390px;height:844px"></div></body></html>`);
  await p.addScriptTag({ content: r.outputFiles[0]!.text });
  await p.evaluate(([view, gone, lost]) => {
    type X = { mount(el: HTMLElement, c: object): void; maps: object; createLiveProvider(c: object, m: object, k: object): object; createTestClock(): object };
    const w = globalThis as unknown as W;
    const x = (globalThis as unknown as { __X: X }).__X;
    w.sent = [];
    w.opened = [];
    let off = gone as boolean;
    let done = false;
    let seen = false;
    const heard = new Set<() => void>();
    w.goOff = () => {
      off = true;
      for (const l of heard) l();
    };
    const task = { id: 't5', kind: 'work', state: 'todo', title: 'Water the plants', assigned: { kind: 'person', id: 'usr_me' } };
    const call = async (cap: string, input: unknown): Promise<unknown> => {
      if (cap === 'tasks.needs_you') return { items: done ? [] : [{ task }], total: done ? 0 : 1 };
      if (cap === 'notifications.list') return { notifications: off && !seen && (input as { level?: string }).level === 'interrupt' ? [{ id: 'n1', kind: 'task.reminder', title: 'Reminder: Water the plants', subject: { type: 'task', id: 't5' } }] : [] };
      // as the server does, it tells the page that something changed
      if (cap === 'tasks.act') return (done = true), w.sent.push([cap, input]), queueMicrotask(() => { for (const l of heard) l(); }), {};
      if (cap === 'notifications.mark_seen' && lost) throw new TypeError('fetch failed');
      if (cap === 'notifications.mark_seen') return (seen = true), w.sent.push([cap, input]), {};
      throw new Error('no such capability: ' + cap);
    };
    const changes = { subscribe: (l: () => void) => (heard.add(l), () => void heard.delete(l)) };
    x.mount(document.getElementById('host')!, { view, theme: 'light', data: x.createLiveProvider({ call, changes }, x.maps, x.createTestClock()), onAction() {}, onOpen: (o: unknown) => w.opened.push(o), now: () => 0, later: () => () => undefined });
  }, [view, gone, lost] as const);
  await p.waitForSelector('.sc');
  return p;
}
const sent = (p: Page): Promise<Sent> => p.evaluate(() => (globalThis as unknown as W).sent);

test('a reminder that goes off while a page is open is said on it, and Show goes to what needs you', async () => {
  const p = await phone('ask', false);
  await p.waitForSelector('.ak-q');
  assert.equal(await p.locator('.remind').count(), 0);
  await p.evaluate(() => (globalThis as unknown as W).goOff());
  await p.waitForSelector('.remind');
  assert.equal(await p.locator('.remind span').innerText(), 'Reminder: Water the plants');
  assert.equal(await p.locator('.remind').getAttribute('role'), 'status');
  await p.locator('.remind-go').click();
  assert.deepEqual(await sent(p), [['notifications.mark_seen', { notificationIds: ['n1'] }]]);
  assert.deepEqual(await p.evaluate(() => (globalThis as unknown as W).opened), [{ kind: 'asks' }]);
  assert.equal(await p.locator('.remind').count(), 0);
  await p.close();
});

test('closing it marks it seen', async () => {
  const p = await phone('home', true);
  await p.locator('.remind [aria-label="Close"]').click();
  assert.deepEqual(await sent(p), [['notifications.mark_seen', { notificationIds: ['n1'] }]]);
  assert.equal(await p.locator('.remind').count(), 0);
  await p.close();
});

test('doing the thing takes its reminder away', async () => {
  const p = await phone('ask', true);
  await p.waitForSelector('.remind');
  await p.locator('.ak-go').click();
  await p.waitForSelector('.remind', { state: 'detached' });
  assert.deepEqual((await sent(p)).map((s) => s[0]).sort(), ['notifications.mark_seen', 'tasks.act']);
  await p.close();
});

test('closing it when the server cannot be reached brings it back', async () => {
  const p = await phone('home', true, true);
  await p.locator('.remind [aria-label="Close"]').click();
  await p.waitForSelector('.remind');
  assert.equal(await p.locator('.remind span').innerText(), 'Reminder: Water the plants');
  await p.close();
});
