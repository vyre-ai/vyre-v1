// Pressing what stands on a piece of work in the ask: your own open task is only Done (tasks.act); work handed in is still decided (tasks.decide). Live maps, a fake client, a real browser.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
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
type W = typeof globalThis & { sent: Sent };

/** The ask over one waiting task, as the server answers it. */
async function ask(task: Record<string, unknown>): Promise<Page> {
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
  await p.setContent('<!doctype html><html><head><meta charset="utf-8"></head><body><div id="host" style="width:390px;height:844px"></div></body></html>');
  await p.addScriptTag({ content: r.outputFiles[0]!.text });
  await p.evaluate((t) => {
    type X = { mount(el: HTMLElement, c: object): void; maps: object; createLiveProvider(c: object, m: object, k: object): object; createTestClock(): object };
    const x = (globalThis as unknown as { __X: X }).__X;
    const sent: Sent = ((globalThis as unknown as W).sent = []);
    const call = async (cap: string, input: unknown): Promise<unknown> => {
      if (cap === 'tasks.needs_you') return { items: sent.length ? [] : [{ task: t }], total: 1 };
      if (cap === 'tasks.act' || cap === 'tasks.decide') return sent.push([cap, input]), {};
      throw new Error('no such capability: ' + cap);
    };
    x.mount(document.getElementById('host')!, { view: 'ask', theme: 'light', data: x.createLiveProvider({ call }, x.maps, x.createTestClock()), onAction() {}, onOpen() {}, now: () => 0, later: () => () => undefined });
  }, task);
  await p.waitForSelector('.ak-q');
  return p;
}
const press = async (p: Page): Promise<Sent> => {
  await p.locator('.ak-go').click();
  await p.waitForFunction(() => (globalThis as unknown as W).sent.length > 0);
  return p.evaluate(() => (globalThis as unknown as W).sent);
};

test('your own open task: one button, Done, and it is sent as your own act', async () => {
  const p = await ask({ id: 't5', kind: 'work', state: 'todo', title: 'Pay the water bill', assigned: { kind: 'person', id: 'usr_me' } });
  assert.equal((await p.locator('.ak-bar button').allInnerTexts()).join('|'), 'Done');
  assert.equal(await p.locator('.ck').count(), 0);
  assert.deepEqual(await press(p), [['tasks.act', { taskId: 't5', action: 'complete' }]]);
  await p.close();
});

test('work handed in is decided as before', async () => {
  const p = await ask({ id: 't6', kind: 'work', state: 'in_review', title: 'Version 3 is ready', assigned: { kind: 'agent', id: 'agt_mira' } });
  assert.deepEqual(await press(p), [['tasks.decide', { taskId: 't6', verdict: 'approve' }]]);
  await p.close();
});
