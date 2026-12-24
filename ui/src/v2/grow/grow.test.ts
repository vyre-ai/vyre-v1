// Behaviour of the "how the agents are getting better" surface on its sample set, in a real browser through the shared harness.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import type { Browser, Page } from 'playwright-core';
import { closeBrowser, openSurface } from '../harness/browser.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
let own: Browser | null = null;
after(async () => {
  await closeBrowser();
  await own?.close();
});

type Ev = { action?: Record<string, unknown>; open?: Record<string, unknown> };
type W = typeof globalThis & { __v2: { events: Ev[] }; __X: { mount: (el: HTMLElement, c: object) => { unmount(): void }; createSampleProvider: (s: unknown) => { get: (q: string, i?: unknown) => Promise<unknown>; watch: (q: string, i: unknown, on: (v: unknown) => void) => () => void }; sample: unknown } };

async function boot(view: string, id?: string, theme: 'light' | 'dark' = 'light'): Promise<Page> {
  const s = await openSurface('grow', { view, ...(id ? { id } : {}), theme, size: { width: 900, height: 1100 } });
  await s.waitFor('.gw-pane');
  return s.page as unknown as Page;
}
const text = (p: Page, sel: string): Promise<string> => p.locator(sel).first().innerText();
const events = (p: Page): Promise<Ev[]> => p.evaluate(() => (window as unknown as W).__v2.events);
const opened = async (p: Page): Promise<Array<Record<string, unknown>>> => (await events(p)).flatMap((e) => (e.open ? [e.open] : []));
const actions = async (p: Page): Promise<Array<Record<string, unknown>>> => (await events(p)).flatMap((e) => (e.action ? [e.action] : []));

async function special(body: () => void): Promise<Page> {
  const r = await build({
    stdin: { contents: `import { mount } from './index.ts'; import { createSampleProvider } from '../provider/sample.ts'; import { sample } from './sample.ts'; (globalThis as unknown as { __X: unknown }).__X = { mount, createSampleProvider, sample };`, resolveDir: here, loader: 'ts' },
    bundle: true,
    format: 'iife',
    write: false,
    platform: 'browser',
    target: 'es2022',
  });
  const css = fs.readFileSync(path.join(here, '../tokens.css'), 'utf8') + fs.readFileSync(path.join(here, 'grow.css'), 'utf8');
  own ??= await chromium.launch({ args: ['--no-sandbox', '--disable-gpu'] });
  const p = await own.newPage({ viewport: { width: 900, height: 1100 } });
  await p.setContent(`<!doctype html><style>${css}</style><div id="host" style="height:1000px"></div>`);
  await p.addScriptTag({ content: r.outputFiles[0]!.text });
  await p.evaluate(`(${body.toString()})()`);
  return p;
}

test('agent: Mira in full, with three trend lines in words and as thin lines', async () => {
  const p = await boot('agent', 'mira');
  assert.equal(await text(p, 'h1'), 'Mira');
  assert.match(await text(p, '.gw-lead'), /^Mira asks you 6 times less than a month ago/);
  assert.deepEqual(await p.locator('.gw-tr b').allInnerTexts(), ['81% to 96%', '12 to 2']);
  assert.equal(await p.locator('.gw-tr polyline').count(), 2);
  assert.doesNotMatch(await p.locator('.v2-grow').innerText(), /lesson/i);
  assert.deepEqual(await p.locator('.gw-sec h2').allInnerTexts(), ['What Mira knows', 'Skills', 'Set up without being asked', 'What you taught Mira']);
  await p.close();
});

test('agent: otto, sage and rook each draw their own page', async () => {
  for (const [id, num] of [['otto', '88% to 97%'], ['sage', '79% to 94%'], ['rook', '83% to 95%']] as const) {
    const p = await boot('agent', id);
    assert.equal(await text(p, '.gw-tr b'), num);
    await p.close();
  }
});

test('agent: each press tells the shell what to open', async () => {
  const p = await boot('agent', 'mira');
  await p.locator('.gw-sec').nth(0).locator('.gw-row').nth(0).click();
  await p.locator('.gw-sec').nth(0).locator('.gw-row').nth(1).click();
  await p.locator('.gw-sec').nth(1).locator('.gw-row').nth(0).click();
  await p.locator('.gw-sec').nth(2).locator('.gw-row').nth(0).click();
  assert.deepEqual(await opened(p), [
    { kind: 'learn', id: 'instantly' },
    { kind: 'app', id: 'outreach' },
    { kind: 'skill', id: 'instantly-use' },
    { kind: 'running', id: 'mira' },
  ]);
  await p.close();
});

test('agent: Remove takes a rule away, tells the shell, and the rule stays gone', async () => {
  const p = await boot('agent', 'mira');
  assert.equal(await p.locator('.gw-rule').count(), 2);
  await p.locator('.gw-rule').first().locator('.gw-rm').click();
  assert.equal(await p.locator('.gw-rule').count(), 1);
  assert.deepEqual(await actions(p), [{ type: 'remove-rule', agent: 'mira', rule: 'Dental clinics only.' }]);
  await p.locator('.gw-rule .gw-rm').click();
  assert.match(await text(p, '.gw-none'), /^No rules from you right now\./);
  await p.close();
});

test('team: one row per agent with three numbers as text; a row opens the agent', async () => {
  const p = await boot('team');
  assert.equal(await p.locator('.gw-trow').count(), 4);
  assert.match(await text(p, '.gw-trow .nums'), /^96% first time, 2 asks per 100$/);
  assert.match(await text(p, '.gw-lead'), /^Every agent asks you less than a month ago\./);
  await p.locator('.gw-trow').nth(2).click();
  assert.deepEqual(await opened(p), [{ kind: 'agent', id: 'sage' }]);
  await p.close();
});

test('text from data is text; two mounts do not share; unmount lets go; the host takes the theme', async () => {
  const d = await boot('agent', 'mira', 'dark');
  assert.equal(await d.locator('.v2.v2-grow[data-theme=dark]').count(), 1);
  await d.close();
  const p = await special(() => {
    const X = (window as unknown as W).__X;
    const mk = (id: string, name?: string): { unmount(): void } => {
      const el = document.createElement('div');
      el.id = id;
      document.body.appendChild(el);
      const data = X.createSampleProvider(X.sample);
      const get = data.get.bind(data);
      const mutate = (g: { agents: Record<string, { name: string }> }): unknown => {
        if (name) g.agents['mira']!.name = name;
        return g;
      };
      (data as { get: unknown }).get = async (q: string, i?: unknown) => mutate((await get(q, i)) as { agents: Record<string, { name: string }> });
      const watch = data.watch.bind(data);
      (data as { watch: unknown }).watch = (q: string, i: unknown, on: (v: unknown) => void) => watch(q, i, (v: unknown) => on(mutate(v as { agents: Record<string, { name: string }> })));
      return X.mount(el, { view: 'agent', id: 'mira', theme: 'light', data, onAction() {}, onOpen() {} });
    };
    mk('one');
    (window as unknown as { two: { unmount(): void } }).two = mk('two', '<img src=x onerror="window.pwned=1">');
  });
  await p.waitForSelector('#two .gw-pane');
  await p.waitForSelector('#one .gw-pane');
  assert.equal(await p.locator('#two img').count(), 0);
  assert.equal(await p.evaluate(() => (window as unknown as { pwned?: number }).pwned), undefined);
  await p.locator('#one .gw-rule .gw-rm').first().click();
  assert.equal(await p.locator('#one .gw-rule').count(), 1);
  assert.equal(await p.locator('#two .gw-rule').count(), 2);
  await p.evaluate(() => (window as unknown as { two: { unmount(): void } }).two.unmount());
  assert.equal(await p.locator('#two *').count(), 0);
  await p.close();
});

test('with no trend data the lines and empty sections are left out', async () => {
  const p = await special(() => {
    const X = (window as unknown as W).__X;
    const a = { name: 'Rhea', role: 'Research', ask: 0, head: '', first: [0, 0], asks: [0, 0], sf: [], sa: [], knows: [], skills: [], set: [], rules: [], sum: 'Research' };
    const data = { get: () => Promise.resolve({ order: ['rhea'], agents: { rhea: a }, teamLead: '' }), watch: () => () => undefined, act: () => Promise.resolve({ ok: true }) };
    X.mount(document.getElementById('host')!, { view: 'agent', id: 'rhea', theme: 'light', data, onAction() {}, onOpen() {} });
  });
  await p.waitForSelector('.gw-pane');
  assert.equal(await p.locator('.gw-tr, .gw-sp').count(), 0);
  assert.deepEqual(await p.locator('.gw-sec h2').allInnerTexts(), ['What you taught Rhea']);
  await p.close();
});
