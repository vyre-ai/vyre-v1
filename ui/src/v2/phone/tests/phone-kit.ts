// What the phone's browser tests share: a page of its own, holding the answers the test hands in.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import type { Browser, Page } from 'playwright-core';
import { openSurface } from '../../harness/browser.ts';

const here = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let own: Browser | null = null;
export const closeOwn = async (): Promise<void> => {
  await own?.close();
};

export type Ev = { action?: Record<string, unknown>; open?: Record<string, unknown> };
declare global {
  interface Window {
    __pick: string[];
    __pickOpts: unknown[];
    __acts: Array<{ name: string; input: { text?: string; files?: File[]; key?: string; thread?: string } }>;
    __fail?: string;
    __failCode?: string;
    __net?: boolean;
    __now?: number;
    __id: string;
    __view: string;
    __ev: Ev[];
    __surface?: { update(n: Partial<{ view: string; id: string }>): void; unmount(): void };
  }
}
export type Home = { needs: number; messages: number; awaySince?: string; cards: Array<{ id: string; n: string; spend?: string; ask?: unknown }> };
type X = { mount: (el: HTMLElement, c: object) => { update(n: Partial<{ view: string; id: string }>): void; unmount(): void }; createSampleProvider: (s: unknown) => { get: (q: string, i?: unknown) => Promise<unknown>; watch: (q: string, i: unknown, on: (v: unknown) => void) => () => void }; sample: unknown; createPickFile: () => (o?: { accept?: string; capture?: string; multiple?: boolean }) => Promise<File[] | null> };
export type W = typeof globalThis & { __X: X; __v2: { events: Ev[]; surface: { say?(t: string): boolean } } };

export const text = (p: Page, sel: string): Promise<string> => p.locator(sel).first().innerText();

/** The phone's script, built once for a test file: building it takes longer than most of the tests. */
let script: Promise<string> | null = null;
const phoneScript = (): Promise<string> =>
  build({
    stdin: { contents: `import { mount } from './index.ts'; import { createPickFile } from '../pick-file.ts'; import { createSampleProvider } from '../provider/sample.ts'; import { sample } from './sample.ts'; Object.assign(globalThis, { __X: { mount, createSampleProvider, sample, createPickFile } });`, resolveDir: here, loader: 'ts' },
    bundle: true,
    format: 'iife',
    write: false,
    platform: 'browser',
    target: 'es2022',
  }).then((r) => r.outputFiles[0]!.text);

/** A page of its own, with the Home the test hands in (the shared harness only holds the sample). */
export async function withHome(change: (h: Home) => void, over: Record<string, unknown> = {}, view = 'home', id = '', realPick = false): Promise<Page> {
  const css = fs.readFileSync(path.join(here, '../tokens.css'), 'utf8') + fs.readFileSync(path.join(here, 'phone.css'), 'utf8');
  own ??= await chromium.launch({ args: ['--no-sandbox', '--disable-gpu'] });
  const p = await own.newPage({ viewport: { width: 390, height: 844 } });
  p.setDefaultTimeout(5000);
  await p.setContent(`<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0}${css}</style></head><body><div id="host" style="width:390px;height:844px"></div></body></html>`);
  await p.addScriptTag({ content: await (script ??= phoneScript()) });
  await p.evaluate(`window.__view = ${JSON.stringify(view)}; window.__id = ${JSON.stringify(id)}`);
  await p.evaluate(`(${((fn: (h: Home) => void, o: Record<string, unknown>, realPick = false) => {
    const x = (window as unknown as W).__X;
    const data = x.createSampleProvider({ ...(x.sample as object), ...o });
    const get = data.get.bind(data);
    (data as { get: unknown }).get = async (q: string, i?: unknown) => {
      const no = (o[q] as { refused?: string } | undefined)?.refused; // an answer the server will not give this person
      if (no) throw Object.assign(new Error('refused'), { code: no });
      const h = (await get(q, i)) as Home;
      if (q === 'phone.home') fn(h); // the test changes Home only; the other answers have their own shapes
      return h;
    };
    const watch = data.watch.bind(data);
    // a test says what the server says next: the provider itself, and what each watch hands to
    const on_ = ((window as unknown as { __on: Record<string, unknown> }).__on = {} as Record<string, unknown>);
    (window as unknown as { __data: unknown }).__data = data;
    (data as { watch: unknown }).watch = (q: string, i: unknown, on: (v: unknown) => void) =>
      watch(q, i, (on_[q] = on, (v: unknown) => {
        if (q === 'phone.home') fn(v as Home);
        on(v);
      }));
    (window as unknown as { __ev: Ev[] }).__ev = [];
    // what the phone's own chooser would hand back, and every write, so a test can see and refuse them
    const w = window;
    w.__acts = [];
    w.__pickOpts = [];
    const act = (data as unknown as { act: (n: string, i: unknown) => Promise<unknown> }).act.bind(data);
    (data as unknown as { act: unknown }).act = async (n: string, i: never) => {
      w.__acts.push({ name: n, input: i });
      if (w.__failCode) throw Object.assign(new Error('x'), { code: w.__failCode });
      if (w.__fail) throw Object.assign(new Error('x'), { sentence: w.__fail });
      if (w.__net) throw Object.assign(new Error('x'), { code: 'network' });
      return act(n, i);
    };
    w.__surface = x.mount(document.getElementById('host')!, { id: w.__id, pickFile: realPick ? x.createPickFile() : async (opts?: unknown) => { w.__pickOpts!.push(opts ?? {}); return (w.__pick ?? []).map((name) => new File(['abc'], name)); }, view: w.__view, theme: 'light', data, now: () => w.__now ?? Date.now(), later: (ms: number, fn: () => void) => { const t = setTimeout(fn, ms); return () => clearTimeout(t); }, onAction: (a: Record<string, unknown>) => w.__ev.push({ action: a }), onOpen: (o: Record<string, unknown>) => w.__ev.push({ open: o }) });
  }).toString()})(${change.toString()}, ${JSON.stringify(over)}, ${JSON.stringify(realPick)})`);
  await p.waitForSelector(view === 'home' ? '.hm' : '.sc');
  return p;
}

/** The phone's Home on its sample set, in the shared harness. */
export async function boot(theme: 'light' | 'dark' = 'light', width = 390): Promise<Page> {
  const s = await openSurface('phone', { view: 'home', theme, size: { width, height: width === 390 ? 844 : 932 } });
  await s.waitFor('.hm');
  return s.page as unknown as Page;
}
export const events = (p: Page): Promise<Ev[]> => p.evaluate(() => (window as unknown as W).__v2.events);
export const opened = async (p: Page): Promise<Array<Record<string, unknown>>> => (await events(p)).flatMap((e) => (e.open ? [e.open] : []));
export const actions = async (p: Page): Promise<Array<Record<string, unknown>>> => (await events(p)).flatMap((e) => (e.action ? [e.action] : []));
