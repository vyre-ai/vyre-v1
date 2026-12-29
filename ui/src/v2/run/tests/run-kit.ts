// Shared start of the browser tests of the Automations surface: the surface on its sample set, what it told the shell, and a page of its own for what the harness cannot do.
import { after } from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import type { Browser, Page } from 'playwright-core';
import { closeBrowser, openSurface } from '../../harness/browser.ts';

const here = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let own: Browser | null = null;
after(async () => {
  await closeBrowser();
  await own?.close();
});

type Ev = { action?: Record<string, unknown>; open?: Record<string, unknown> };
export type W = typeof globalThis & { __v2: { events: Ev[]; surface: { say?(t: string): boolean; hint?(): string; unmount(): void } }; __X: { mount: (el: HTMLElement, c: object) => { unmount(): void }; createSampleProvider: (s: unknown) => { get: (q: string, i?: unknown) => Promise<unknown>; watch: (q: string, i: unknown, on: (v: unknown) => void) => () => void }; sample: unknown } };

export async function boot(view: string, id?: string, start: string[] = [], theme: 'light' | 'dark' = 'light', width = 900): Promise<Page> {
  const s = await openSurface('run', { view, ...(id ? { id } : {}), start, theme, size: { width, height: 1100 } });
  await s.waitFor('.rn-page, .rn-lp, .rn-ppage');
  return s.page as unknown as Page;
}
export const events = (p: Page): Promise<Ev[]> => p.evaluate(() => (window as unknown as W).__v2.events);
export const actions = async (p: Page): Promise<Array<Record<string, unknown>>> => (await events(p)).flatMap((e) => (e.action ? [e.action] : []));
export const opened = async (p: Page): Promise<Array<Record<string, unknown>>> => (await events(p)).flatMap((e) => (e.open ? [e.open] : []));
export const text = (p: Page, sel: string): Promise<string> => p.locator(sel).first().innerText();
export const status = (p: Page): Promise<string> => text(p, '[data-status]');

/** A page of its own for what the shared harness cannot do: a second mount, or data the sample does not hold. */
export async function special(body: (X: W['__X'], el: HTMLElement) => void): Promise<Page> {
  const r = await build({
    stdin: { contents: `import { mount } from './index.ts'; import { createSampleProvider } from '../provider/sample.ts'; import { sample } from './sample.ts'; (globalThis as unknown as { __X: unknown }).__X = { mount, createSampleProvider, sample };`, resolveDir: here, loader: 'ts' },
    bundle: true,
    format: 'iife',
    write: false,
    platform: 'browser',
    target: 'es2022',
  });
  const css = fs.readFileSync(path.join(here, '../tokens.css'), 'utf8') + fs.readFileSync(path.join(here, 'run.css'), 'utf8');
  own ??= await chromium.launch({ args: ['--no-sandbox', '--disable-gpu'] });
  const p = await own.newPage({ viewport: { width: 900, height: 1100 } });
  await p.setContent(`<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0}${css}</style></head><body><div id="host" style="height:1000px"></div></body></html>`);
  await p.addScriptTag({ content: r.outputFiles[0]!.text });
  await p.evaluate(`(${body.toString()})(window.__X, document.getElementById('host'))`);
  return p;
}
