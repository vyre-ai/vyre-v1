// The project's browser and terminals on the phone are the work surface's own view, mounted through the shell's `mountSurface`. One implementation.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import type { Browser } from 'playwright-core';

const here = path.dirname(fileURLToPath(import.meta.url));
let browser: Browser | null = null;
after(async () => {
  await browser?.close();
});

type Mounted = { name: string; view: string; id: string | undefined; updates: number; unmounted: boolean };
type X = { mount: (el: HTMLElement, c: object) => { update(c: object): void; unmount(): void }; createSampleProvider: (s: unknown) => object; sample: unknown };

async function page(withMount: boolean, joining = false): Promise<import('playwright-core').Page> {
  const r = await build({
    stdin: { contents: `import { mount } from './index.ts'; import { createSampleProvider } from '../provider/sample.ts'; import { sample } from './sample.ts'; (globalThis as unknown as { __X: unknown }).__X = { mount, createSampleProvider, sample };`, resolveDir: here, loader: 'ts' },
    bundle: true,
    format: 'iife',
    write: false,
    platform: 'browser',
    target: 'es2022',
  });
  const css = fs.readFileSync(path.join(here, '../tokens.css'), 'utf8') + fs.readFileSync(path.join(here, 'phone.css'), 'utf8');
  browser ??= await chromium.launch({ args: ['--no-sandbox', '--disable-gpu'] });
  const p = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await p.setContent(`<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0}${css}</style></head><body><div id="host" style="width:390px;height:844px"></div></body></html>`);
  await p.addScriptTag({ content: r.outputFiles[0]!.text });
  await p.evaluate(([wm, join]) => {
    const x = (globalThis as unknown as { __X: X }).__X;
    const w = window as unknown as { log: Mounted[]; s: { update(c: object): void; unmount(): void } };
    w.log = [];
    const mountSurface = (name: string, el: HTMLElement, c: { view: string; id?: string }): { update(): void; unmount(): void } => {
      const rec: Mounted = { name, view: c.view, id: c.id, updates: 0, unmounted: false };
      w.log.push(rec);
      el.innerHTML = '<div class="work-stub">the work surface</div>';
      return { update: () => void rec.updates++, unmount: () => void (rec.unmounted = true) };
    };
    const data = x.createSampleProvider(x.sample) as { get(q: string, i?: unknown): Promise<unknown> };
    const get = data.get.bind(data);
    if (join) data.get = async (q, i) => (q === 'phone.waiting' ? { listening: false, asks: [{ id: 'j1' }] } : get(q, i));
    w.s = x.mount(document.getElementById('host')!, { view: 'work', id: 'calls', theme: 'light', data, onAction() {}, onOpen() {}, now: () => 0, later: () => () => undefined, ...(wm ? { mountSurface } : {}) });
  }, [withMount, joining] as const);
  return p;
}

test('the browser and terminals are the work surface, mounted in the phone’s page for this project', async () => {
  const p = await page(true);
  await p.waitForSelector('.work-stub');
  const log = await p.evaluate(() => (window as unknown as { log: Mounted[] }).log);
  assert.deepEqual(log.map((l) => [l.name, l.view, l.id]), [['work', 'work', 'calls']]);
  assert.equal(await p.locator('.v2-phone .wkmount .work-stub').count(), 1);
  await p.evaluate(() => (window as unknown as { s: { update(c: object): void } }).s.update({ theme: 'dark' }));
  assert.equal((await p.evaluate(() => (window as unknown as { log: Mounted[] }).log))[0]!.updates, 1);
  assert.equal(await p.locator('#host[data-theme=light]').count(), 1);
  await p.evaluate(() => (window as unknown as { s: { unmount(): void } }).s.unmount());
  assert.equal((await p.evaluate(() => (window as unknown as { log: Mounted[] }).log))[0]!.unmounted, true);
  assert.equal(await p.locator('#host *').count(), 0);
  await p.close();
});

test('the work surface stays on the page when the phone draws again behind it', async () => {
  const p = await page(true, true);
  await p.waitForSelector('#host');
  await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  assert.equal(await p.locator('.wkmount .work-stub').count(), 1);
  await p.close();
});

test('without a shell to mount it, the page says what it is, quietly', async () => {
  const p = await page(false);
  await p.waitForSelector('.wkmount .wempty');
  assert.equal(await p.locator('.wkmount .wempty').innerText(), 'Browser');
  await p.close();
});
