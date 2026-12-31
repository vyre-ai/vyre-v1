// The two lists with archived rows, on made-up data of a short and a long account. Only the test and the pictures use it.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import type { Browser, Page } from 'playwright-core';
import { build as harness } from '../../harness/build.ts';

const phone = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 17, 9);

const NAMES = ['Price list for spring', 'Ring back the Patels', 'Supplier contract', 'Website copy', 'Invoice 2041', 'Holiday rota', 'Quote for the school', 'Van insurance', 'New starter forms', 'Menu photos'];
const name = (i: number): string => NAMES[i % NAMES.length]! + (i < NAMES.length ? '' : ` ${Math.floor(i / NAMES.length) + 1}`);
const AGENTS = ['mira', 'otto', 'sage', 'rook'];

export type Size = 'short' | 'long';

const thread = (id: string, n: string, i: number, more: object = {}): object => ({ id, n, who: [AGENTS[i % 4]!], line: 'Done for now', at: i < 2 ? `${i + 2} min` : `${i} days`, st: 'idle', q: '', asks: [], live: null, only: null, ...more });

export function threadsData(size: Size): object {
  const open = [
    thread('t0', 'Which price goes on the menu', 0, { st: 'needsYou', line: 'Waiting for your answer', q: 'Is the lunch price 9 or 10?' }),
    thread('t1', 'Ring back the Patels', 1, { st: 'working', line: 'Otto is writing the notes' }),
    thread('t2', 'Supplier contract', 2, { line: 'Sage sent you the draft', unread: true }),
    ...(size === 'long' ? Array.from({ length: 57 }, (_, k) => thread(`t${k + 3}`, name(k + 3), k + 3, k === 30 ? { unread: true, line: 'Mira replied' } : {})) : []),
  ];
  const away = Array.from({ length: size === 'long' ? 12 : 2 }, (_, k) => thread(`a${k}`, k ? name(k + 4) : 'Old opening hours', k + 20, { archived: true, line: 'Finished' }));
  return { project: { id: 'calls', n: 'Front desk' }, threads: [...open, ...away] };
}

export function chatsData(size: Size): object[] {
  const chat = (id: string, title: string, days: number, more: object = {}): object => ({ id, title, at: NOW - days * DAY, agents: [AGENTS[days % 4]!], people: [], ...more });
  const open = Array.from({ length: size === 'long' ? 300 : 3 }, (_, k) => chat(`c${k}`, size === 'long' ? name(k) : ['Price list', 'Ring back the Patels', 'Supplier contract'][k]!, k, k === 1 ? { unread: true } : {}));
  const away = Array.from({ length: size === 'long' ? 12 : 2 }, (_, k) => chat(`z${k}`, k ? `Old quote ${k}` : 'Old opening hours', 40 + k, { archived: true }));
  return [...open, ...away];
}

let script: Promise<{ js: string }> | null = null;
// the page's stylesheet is the harness's own, so the composer and the faces are drawn as the product draws them
let sheet: Promise<string> | null = null;
const styles = (): Promise<string> => (sheet ??= harness().then((r) => fs.readFileSync(path.join(path.dirname(r.html), 'harness.css'), 'utf8')));
const bundle = (): Promise<{ js: string }> => {
  return (script ??= build({
    stdin: { contents: "import { mount } from './index.ts'; import { createSampleProvider } from '../provider/sample.ts'; import { sample } from './sample.ts'; Object.assign(globalThis, { __X: { mount, createSampleProvider, sample } });", resolveDir: phone, loader: 'ts' },
    bundle: true, format: 'iife', write: false, platform: 'browser', target: 'es2022',
  }).then((r) => ({ js: r.outputFiles[0]!.text })));
};

let browser: Browser | null = null;
export const close = async (): Promise<void> => void (await browser?.close());

export interface Opened { page: Page; acts(): Promise<Array<{ name: string; input: { threadId?: string } }>>; opened(): Promise<Array<Record<string, unknown>>>; errors: string[] }

export async function open(list: 'chats' | 'threads' | 'home', size: Size, o: { theme?: 'light' | 'dark'; touch?: boolean; refuse?: boolean } = {}): Promise<Opened> {
  const theme = o.theme ?? 'light';
  const [{ js }, css] = await Promise.all([bundle(), styles()]);
  browser ??= await chromium.launch({ args: ['--no-sandbox', '--disable-gpu'] });
  const context = await browser.newContext({ viewport: { width: 420, height: 860 }, colorScheme: theme, reducedMotion: 'reduce', ...(o.touch ? { hasTouch: true, isMobile: true } : {}) });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e.message)));
  await page.setContent(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>html{height:100%}body{margin:0;height:100%}${css}</style></head><body><div id="host" class="v2" data-theme="${theme}" style="position:absolute;inset:0;overflow:hidden"></div></body></html>`);
  await page.addScriptTag({ content: js });
  const over = list === 'home' ? {} : list === 'chats' ? { 'phone.chats': chatsData(size) } : { 'phone.threads': threadsData(size) };
  await page.evaluate(([data, view, id, th, refuse, now]) => {
    const w = window as unknown as { __X: { mount: (el: HTMLElement, c: object) => void; createSampleProvider: (s: object, c: object) => { act(n: string, i: unknown): Promise<unknown> }; sample: object }; __acts: unknown[]; __opened: unknown[] };
    const clock = { now: () => now as number, later: (ms: number, fn: () => void) => { const t = setTimeout(fn, ms); return () => clearTimeout(t); } };
    const provider = w.__X.createSampleProvider({ ...w.__X.sample, ...(data as object) }, clock);
    w.__acts = [];
    w.__opened = [];
    const act = provider.act.bind(provider);
    provider.act = async (n, i) => {
      w.__acts.push({ name: n, input: i });
      if (refuse) throw Object.assign(new Error('refused'), { sentence: 'That could not be saved.' });
      return act(n, i);
    };
    w.__X.mount(document.getElementById('host')!, { view, id, theme: th, data: provider, now: clock.now, later: clock.later, pickFile: async () => [], copy: async () => true, onAction: () => undefined, onOpen: (t: unknown) => void w.__opened.push(t), askAgent: () => undefined });
  }, [over, list === 'home' ? 'home' : list === 'chats' ? 'find' : 'threads', list === 'home' ? '' : list === 'chats' ? 'chats' : 'calls', theme, !!o.refuse, NOW] as const);
  await page.waitForSelector('.sw');
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  return { page, errors, acts: () => page.evaluate(() => (window as unknown as { __acts: never[] }).__acts), opened: () => page.evaluate(() => (window as unknown as { __opened: never[] }).__opened) };
}

/** Slide a row to the left with the mouse held. */
export async function slide(page: Page, id: string, by = -120): Promise<void> {
  const box = (await page.locator(`.sw[data-sw="${id}"]`).boundingBox())!;
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + box.width / 2, y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + by, y, { steps: 8 });
  await page.mouse.up();
}
