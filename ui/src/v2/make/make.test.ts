// Behaviour of the "what a project is made of" surface on its sample set, in a real browser through the shared harness. The set-up clock is the sample's own (`make.tick`): the surface reads no clock.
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
type W = typeof globalThis & {
  __v2: { events: Ev[]; provider: { act(a: string, i?: unknown): Promise<unknown> }; surface: { say?(t: string): boolean; unmount(): void } };
  __X: { mount: (el: HTMLElement, c: object) => { unmount(): void }; createSampleProvider: (s: unknown) => { get: (q: string, i?: unknown) => Promise<unknown> }; sample: unknown };
};

async function boot(view: string, start: string[] = [], theme: 'light' | 'dark' = 'light'): Promise<Page> {
  const s = await openSurface('make', { view, id: 'calls', start, theme, size: { width: 900, height: 1100 } });
  await s.waitFor('.mk-pane');
  return s.page as unknown as Page;
}
const text = (p: Page, sel: string): Promise<string> => p.locator(sel).first().innerText();
const events = (p: Page): Promise<Ev[]> => p.evaluate(() => (window as unknown as W).__v2.events);
const opened = async (p: Page): Promise<Array<Record<string, unknown>>> => (await events(p)).flatMap((e) => (e.open ? [e.open] : []));
/** Move the shared test clock on by `sec` seconds, 200 ms at a time, letting the surface answer each step. */
const tick = async (p: Page, sec: number): Promise<void> => {
  for (let n = 0; n < Math.round((sec * 1000) / 200); n++)
    await p.evaluate(async () => {
      (window as unknown as { __v2: { clock: { advance(n: number): void } } }).__v2.clock.advance(200);
      await new Promise((r) => setTimeout(r, 25));
    });
};

test('made: nine parts and two guards, each with a count and a sentence', async () => {
  const p = await boot('made');
  assert.equal(await p.locator('.mk-part').count(), 11);
  assert.equal(await p.locator('.mk-sec').first().locator('.mk-part').count(), 9);
  assert.match(await text(p, '.mk-lead'), /^Nothing here was built for cold email\./);
  assert.deepEqual(await p.locator('.mk-hd .mk-tx b').allInnerTexts(), ['Goal', 'Agents', 'Tasks', 'Tools', 'Skills', 'Records', 'Files', 'Automations', 'Views', 'Secrets', 'Asks']);
  assert.equal(await text(p, '.mk-part:nth-of-type(2) .mk-n'), '4');
  await p.close();
});

test('made: a row opens in place and shuts again; open=agents+tools opens two at the start', async () => {
  const p = await boot('made');
  await p.locator('.mk-hd[data-k=agents]').click();
  assert.equal(await p.locator('.mk-part.open .mk-it').count(), 4);
  assert.equal(await p.locator('.mk-hd[data-k=agents]').getAttribute('aria-expanded'), 'true');
  await p.locator('.mk-hd[data-k=agents]').click();
  assert.equal(await p.locator('.mk-part.open').count(), 0);
  await p.close();
  const q = await boot('made', ['open=agents+tools']);
  assert.equal(await q.locator('.mk-part.open').count(), 2);
  await q.close();
});

test('made: pressing an item tells the shell what to open', async () => {
  const p = await boot('made', ['open=goal+agents+tools+skills+records+files+loops+views+secrets+asks']);
  for (const k of ['goal', 'agents', 'tools', 'records', 'files', 'views', 'secrets']) await p.locator(`.mk-hd[data-k=${k}] ~ .mk-its .mk-it`).first().click();
  const o = await opened(p);
  assert.deepEqual(o.map((x) => x['kind']), ['goal', 'agent', 'learn', 'tool', 'tool', 'app', 'vault']);
  assert.deepEqual(o[1], { kind: 'agent', id: 'mira' });
  assert.deepEqual(o[2], { kind: 'learn', id: 'instantly' });
  await p.close();
});

test('parts: nine parts and two guards in plain words, with an example each', async () => {
  const p = await boot('parts');
  assert.equal(await p.locator('.mk-pr').count(), 11);
  assert.match(await text(p, '.mk-lead'), /^Nine parts and two guards\./);
  assert.match(await text(p, '.mk-pr:nth-of-type(1) small'), /^In this Space: Mira/);
  const all = await p.locator('.v2-make').innerText();
  assert.doesNotMatch(all, /\bloops?\b|primitive/i);
  assert.match(all, /Automation/);
  await p.close();
});

test('assemble, done: every line ticked, the ready line opens the project', async () => {
  const p = await boot('assemble', ['done']);
  assert.equal(await p.locator('.mk-ar').count(), 7);
  assert.equal(await p.locator('.mk-ar.done').count(), 7);
  assert.equal(await text(p, '[data-r=sub]'), 'Everything is set up.');
  assert.equal(await p.locator('.mk-again').count(), 0);
  await p.locator('.mk-rd').click();
  assert.deepEqual(await opened(p), [{ kind: 'goal', id: 'calls' }]);
  assert.match(await text(p, '.mk-rd'), /^Ready\. First report at 17:00\./);
  await p.close();
});

test('assemble, still: stops at Building Outreach, 2 of 4 screens, with the earlier lines ticked', async () => {
  const p = await boot('assemble', ['still']);
  assert.equal(await p.locator('.mk-ar').count(), 5);
  assert.equal(await p.locator('.mk-ar.done').count(), 4);
  assert.equal(await text(p, '.mk-ar:last-child .t'), 'Building Outreach, 2 of 4 screens.');
  assert.equal(await p.locator('.mk-ready').count(), 0);
  await p.close();
});

test('assemble, live: Watch it again starts over; lines arrive about every 1.5 s of the sample clock, counts tick, then Ready', async () => {
  const p = await boot('assemble');
  assert.equal(await p.locator('.mk-ar.done').count(), 7);
  await p.locator('.mk-again').click();
  await p.waitForFunction(() => document.querySelectorAll('.mk-ar').length === 1 && !document.querySelector('.mk-ready'));
  await tick(p, 3);
  await p.waitForFunction(() => document.querySelectorAll('.mk-ar').length === 3);
  assert.match(await text(p, '.mk-ar:nth-child(2) .t'), /^Learning Instantly, \d+ of 14 tools tried\.$/);
  await tick(p, 6);
  await p.waitForFunction(() => document.querySelectorAll('.mk-ar').length === 7);
  assert.equal(await p.locator('.mk-ready').count(), 0);
  await tick(p, 4);
  await p.waitForSelector('.mk-ready');
  assert.equal(await p.locator('.mk-ar.done').count(), 7);
  await p.close();
});

test('made: said in words, the change goes to Mira and a quiet line confirms it', async () => {
  const p = await boot('made');
  assert.equal(await p.evaluate(() => (window as unknown as W).__v2.surface.say!('Add a Slack tool')), true);
  assert.match(await text(p, '[data-sent]'), /^Sent to Mira\./);
  assert.deepEqual((await events(p)).flatMap((e) => (e.action ? [e.action] : [])), [{ type: 'change', id: 'calls', text: 'Add a Slack tool' }]);
  await p.close();
  const q = await boot('parts');
  assert.equal(await q.evaluate(() => (window as unknown as W).__v2.surface.say!('hello')), false);
  await q.close();
});

test('the host takes the theme; unmount lets go; text from data is text', async () => {
  const d = await boot('made', [], 'dark');
  assert.equal(await d.locator('.v2.v2-make[data-theme=dark]').count(), 1);
  await d.close();
  const r = await build({
    stdin: { contents: `import { mount } from './index.ts'; import { createSampleProvider } from '../provider/sample.ts'; import { sample } from './sample.ts'; (globalThis as unknown as { __X: unknown }).__X = { mount, createSampleProvider, sample };`, resolveDir: here, loader: 'ts' },
    bundle: true,
    format: 'iife',
    write: false,
    platform: 'browser',
    target: 'es2022',
  });
  const css = fs.readFileSync(path.join(here, '../tokens.css'), 'utf8') + fs.readFileSync(path.join(here, 'make.css'), 'utf8');
  own ??= await chromium.launch({ args: ['--no-sandbox', '--disable-gpu'] });
  const p = await own.newPage();
  await p.setContent(`<!doctype html><style>${css}</style><div id="host"></div>`);
  await p.addScriptTag({ content: r.outputFiles[0]!.text });
  await p.evaluate(() => {
    const X = (window as unknown as W).__X;
    const data = X.createSampleProvider(X.sample);
    const get = data.get.bind(data);
    (data as { get: unknown }).get = async (q: string, i?: unknown) => {
      const m = (await get(q, i)) as { parts: Array<{ name: string; sum: string }> };
      m.parts[0]!.name = '<img src=x onerror="window.pwned=1">';
      m.parts[0]!.sum = '<b>x</b>';
      return m;
    };
    (window as unknown as { s: { unmount(): void } }).s = X.mount(document.getElementById('host')!, { view: 'made', theme: 'light', data, onAction() {}, onOpen() {} });
  });
  await p.waitForSelector('.mk-pane');
  assert.equal(await p.locator('#host img, #host b b').count(), 0);
  assert.equal(await p.evaluate(() => (window as unknown as { pwned?: number }).pwned), undefined);
  await p.evaluate(() => (window as unknown as { s: { unmount(): void } }).s.unmount());
  assert.equal(await p.locator('#host *').count(), 0);
  assert.equal(await p.locator('#host.v2').count(), 0);
  await p.close();
});
