// Behaviour of the phone's Home on its sample set, in a real browser through the shared harness, at phone width.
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
type Home = { needs: number; messages: number; awaySince?: string; cards: Array<{ id: string; n: string; spend?: string; ask?: unknown }> };
type X = { mount: (el: HTMLElement, c: object) => { unmount(): void }; createSampleProvider: (s: unknown) => { get: (q: string, i?: unknown) => Promise<unknown>; watch: (q: string, i: unknown, on: (v: unknown) => void) => () => void }; sample: unknown };
type W = typeof globalThis & { __v2: { events: Ev[]; surface: { say?(t: string): boolean } }; __X: X };

async function boot(theme: 'light' | 'dark' = 'light', width = 390): Promise<Page> {
  const s = await openSurface('phone', { view: 'home', theme, size: { width, height: width === 390 ? 844 : 932 } });
  await s.waitFor('.hm');
  return s.page as unknown as Page;
}
const events = (p: Page): Promise<Ev[]> => p.evaluate(() => (window as unknown as W).__v2.events);
const opened = async (p: Page): Promise<Array<Record<string, unknown>>> => (await events(p)).flatMap((e) => (e.open ? [e.open] : []));
const actions = async (p: Page): Promise<Array<Record<string, unknown>>> => (await events(p)).flatMap((e) => (e.action ? [e.action] : []));
const text = (p: Page, sel: string): Promise<string> => p.locator(sel).first().innerText();

/** A page of its own, with the Home the test hands in (the shared harness only holds the sample). */
async function withHome(change: (h: Home) => void, over: Record<string, unknown> = {}, view = 'home'): Promise<Page> {
  const r = await build({
    stdin: { contents: `import { mount } from './index.ts'; import { createSampleProvider } from '../provider/sample.ts'; import { sample } from './sample.ts'; (globalThis as unknown as { __X: unknown }).__X = { mount, createSampleProvider, sample };`, resolveDir: here, loader: 'ts' },
    bundle: true,
    format: 'iife',
    write: false,
    platform: 'browser',
    target: 'es2022',
  });
  const css = fs.readFileSync(path.join(here, '../tokens.css'), 'utf8') + fs.readFileSync(path.join(here, 'phone.css'), 'utf8');
  own ??= await chromium.launch({ args: ['--no-sandbox', '--disable-gpu'] });
  const p = await own.newPage({ viewport: { width: 390, height: 844 } });
  await p.setContent(`<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0}${css}</style></head><body><div id="host" style="width:390px;height:844px"></div></body></html>`);
  await p.addScriptTag({ content: r.outputFiles[0]!.text });
  await p.evaluate(`window.__view = ${JSON.stringify(view)}`);
  await p.evaluate(`(${((fn: (h: Home) => void, o: Record<string, unknown>) => {
    const x = (window as unknown as W).__X;
    const data = x.createSampleProvider({ ...(x.sample as object), ...o });
    const get = data.get.bind(data);
    (data as { get: unknown }).get = async (q: string, i?: unknown) => {
      const h = (await get(q, i)) as Home;
      if (q === 'phone.home') fn(h); // the test changes Home only; the other answers have their own shapes
      return h;
    };
    const watch = data.watch.bind(data);
    (data as { watch: unknown }).watch = (q: string, i: unknown, on: (v: unknown) => void) =>
      watch(q, i, (v: unknown) => {
        if (q === 'phone.home') fn(v as Home);
        on(v);
      });
    (window as unknown as { __ev: Ev[] }).__ev = [];
    x.mount(document.getElementById('host')!, { view: (window as unknown as { __view: string }).__view, theme: 'light', data, now: () => Date.now(), onAction: (a: Record<string, unknown>) => (window as unknown as { __ev: Ev[] }).__ev.push({ action: a }), onOpen() {} });
  }).toString()})(${change.toString()}, ${JSON.stringify(over)})`);
  await p.waitForSelector(view === 'home' ? '.hm' : '.sc');
  return p;
}

test('the top line is words and two counts: needs you in amber, messages in grey; nothing at zero', async () => {
  const p = await boot();
  assert.equal(await text(p, '.nwb'), 'Northwind');
  assert.equal(await text(p, '.hm-c.am'), '4');
  assert.equal(await text(p, '.hm-c:not(.am)'), '7');
  assert.equal(await p.locator('.hm-c.am').getAttribute('aria-label'), '4 need you');
  await p.close();
  const z = await withHome((h) => {
    h.needs = 0;
    h.messages = 0;
  });
  assert.equal(await z.locator('.hm-c').count(), 0);
  await z.close();
});

test('one card per project, the ones that need you first, each with outcome, one word and what is happening', async () => {
  const p = await boot();
  assert.equal(await p.locator('.pc').count(), 8);
  const ids = await p.locator('[data-card]').evaluateAll((n) => n.map((x) => x.getAttribute('data-card')));
  assert.deepEqual(ids.slice(0, 2), ['calls', 'inv']);
  const first = p.locator('[data-card=calls]');
  assert.equal(await first.locator('.pc-num b').innerText(), '3');
  assert.equal(await first.locator('.pc-st').innerText(), 'On pace');
  assert.match(await first.locator('.pc-s').innerText(), /^Sage is checking 94 new emails/);
  assert.equal(await first.locator('.pc-tr').count(), 1);
  const partner = p.locator('[data-card=partner]');
  assert.equal(await partner.locator('.pc-steps i').count(), 5);
  assert.match(await partner.locator('.pc-num').innerText(), /Their review\s+step 3 of 5/);
  assert.equal(await p.locator('[data-card=brand] .pc-tr').count(), 0);
  await p.close();
});

test('the question is the amber line: urgent first, with its reason; it opens the decision', async () => {
  const p = await boot();
  const a = p.locator('[data-card=calls] .pca');
  assert.match(await a.innerText(), /^Urgent\s+Send version 3 to 120 dental clinics\?\s+Window closes 17:00$/);
  assert.equal(await p.locator('[data-card=inv] .pca .urg').count(), 0);
  assert.equal(await p.locator('[data-card=ads] .pca').count(), 0);
  await a.click();
  await p.locator('[data-card=inv] .pca').click();
  assert.deepEqual(await opened(p), [{ kind: 'ask', id: 'g-v3', view: 'calls' }, { kind: 'ask', id: 'inv', view: 'inv' }]);
  await p.close();
});

test('money shows only above zero, as one grey line', async () => {
  const p = await boot();
  assert.equal(await text(p, '[data-card=calls] .pc-c'), '$212 of $600');
  assert.equal(await text(p, '[data-card=inv] .pc-c'), '$3');
  assert.equal(await p.locator('.pc-c').evaluateAll((n) => n.every((x) => /^\$/.test(x.textContent ?? ''))), true);
  await p.close();
  const q = await withHome((h) => {
    delete h.cards[1]!.spend;
  });
  assert.equal(await q.locator('[data-card=inv] .pc-c').count(), 0);
  await q.close();
});

test('pressing a card, the counts, search and your picture tells the shell where to go', async () => {
  const p = await boot();
  await p.locator('[data-card=ads] .pcm').click();
  await p.locator('.hm-c.am').click();
  await p.locator('.hm-c:not(.am)').click();
  await p.locator('button[aria-label=Search]').click();
  await p.locator('button[aria-label=You]').click();
  await p.getByRole('menuitem', { name: 'Your agents' }).click();
  await p.locator('.nwb').click();
  // .nwb now opens the nav menu, not the space view; nav-go items open the section
  assert.deepEqual(await opened(p), [{ kind: 'project', id: 'ads' }, { kind: 'asks' }, { kind: 'mail' }, { kind: 'find' }, { kind: 'team' }]);
  await p.close();
});

test('the composer: Send appears with text, Enter sends, the shell hears it', async () => {
  const p = await boot();
  assert.equal(await p.locator('.cm.has').count(), 0);
  await p.locator('input[data-in=draft]').fill('Make me a dashboard for Stripe');
  assert.equal(await p.locator('.cm.has').count(), 1);
  await p.locator('input[data-in=draft]').press('Enter');
  assert.deepEqual(await actions(p), [{ type: 'say', text: 'Make me a dashboard for Stripe' }]);
  assert.equal(await p.locator('input[data-in=draft]').inputValue(), '');
  assert.equal(await p.evaluate(() => (window as unknown as W).__v2.surface.say!('Add my Stripe revenue')), true);
  await p.close();
});

test('the writing box draws no square frame inside its round shape; a button reached by keyboard still shows its ring', async () => {
  const p = await withHome(() => {});
  const outline = (sel: string): Promise<string> => p.locator(sel).evaluate((el) => getComputedStyle(el).outlineStyle);
  await p.locator('.cm input').click();
  assert.equal(await outline('.cm input'), 'none');
  await p.keyboard.press('Shift+Tab');
  assert.equal(await outline('.cm .cm-p'), 'solid');
  await p.close();
});

test('away is one grey line, only while away', async () => {
  const p = await withHome((h) => {
    h.awaySince = '14:20';
  });
  assert.equal(await text(p, '.hm-aw'), 'Away since 14:20');
  await p.close();
  const q = await boot();
  assert.equal(await q.locator('.hm-aw').count(), 0);
  await q.close();
});

test('every control is a named button, the card text is text, and both themes at both widths draw', async () => {
  const p = await boot();
  const unnamed = await p.locator('.v2-phone button').evaluateAll((n) => n.filter((x) => !(x.textContent ?? '').trim() && !x.getAttribute('aria-label')).length);
  assert.equal(unnamed, 0);
  await p.close();
  const e = await withHome((h) => {
    h.cards[0]!.n = '<img src=x onerror="window.pwned=1">';
  });
  assert.equal(await e.locator('#host img').count(), 0);
  assert.match(await text(e, '[data-card=calls] .pc-n'), /<img src=x/);
  await e.close();
  for (const [theme, w] of [['light', 390], ['dark', 390], ['light', 430], ['dark', 430]] as const) {
    const q = await boot(theme, w);
    assert.equal(await q.locator(`.v2.v2-phone[data-theme=${theme}]`).count(), 1);
    const over = await q.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    assert.equal(over, false, `${theme} ${w} does not scroll sideways`);
    await q.close();
  }
});

test('your picture opens a small list under it: your agents, the team, settings; pressing outside closes it', async () => {
  const p = await boot();
  const me = p.locator('button[aria-label=You]');
  assert.equal(await p.getByRole('menu').count(), 0);
  await me.click();
  assert.equal(await me.getAttribute('aria-expanded'), 'true');
  const rows = await p.getByRole('menuitem').allInnerTexts();
  assert.deepEqual(rows.filter((x) => x !== 'Mail'), ['New project', 'Your agents', 'Team', 'Settings']);
  const [at, list] = [await me.boundingBox(), await p.getByRole('menu').boundingBox()];
  assert.ok(at && list && list.y >= at.y + at.height - 4 && list.x >= 0 && Math.abs(list.x + list.width - (at.x + at.width)) < 12, 'under the picture, on screen');
  await p.mouse.click(20, 700);
  assert.equal(await p.getByRole('menu').count(), 0);
  await me.click();
  await p.getByRole('menuitem', { name: 'Team', exact: true }).click();
  assert.equal(await p.getByRole('menu').count(), 0);
  await me.click();
  await p.getByRole('menuitem', { name: 'Settings' }).click();
  assert.deepEqual(await opened(p), [{ kind: 'settings', view: 'members' }, { kind: 'settings' }]);
  await p.close();
});

test('New project under your initial starts the sentence in the box, ready to name it', async () => {
  const p = await boot();
  await p.locator('button[aria-label=You]').click();
  await p.getByRole('menuitem', { name: 'New project' }).click();
  assert.equal(await p.locator('input[data-in=draft]').inputValue(), 'Start a project called ');
  assert.equal(await p.getByRole('menu').count(), 0);
  await p.close();
});

test('a drafted goal waits for Start on the phone: counted, on the card, and Start starts it', async () => {
  const p = await withHome(() => {}, {
    'phone.home': { space: 'Acme', needs: 0, asksApart: true, messages: 0, placeholder: 'Ask', cards: [{ id: 'g_draft', projectId: 'g_draft', n: 'Book 10 demo calls', word: true, num: 'Draft', of: '', st: '', now: '', draft: true }] },
    'phone.asks': { asks: [], total: 0 },
    'phone.pause': { may: true, draft: true, live: false, paused: false, by: '', at: 0, budget: false },
  });
  await p.waitForSelector('.pca');
  assert.equal(await p.locator('button[aria-label="1 needs you"]').count(), 1);
  assert.match(await text(p, '.pca'), /Ready to start/);
  assert.equal(await p.locator('.pc-m').count(), 0, 'no big Draft word beside Ready to start');
  await p.getByRole('button', { name: 'Start', exact: true }).click();
  assert.deepEqual(await p.evaluate(() => (window as unknown as { __ev: Ev[] }).__ev.flatMap((e) => (e.action?.['type'] === 'start' ? [e.action] : []))), [{ type: 'start', id: 'g_draft' }]);
  await p.close();
});

test('the question page holds a drafted goal with only Start', async () => {
  const p = await withHome(() => {}, {
    'phone.home': { space: 'Acme', needs: 0, asksApart: true, messages: 0, placeholder: 'Ask', cards: [{ id: 'g_draft', projectId: 'g_draft', n: 'Book 10 demo calls', word: true, num: 'Draft', of: '', st: '', now: '', draft: true }] },
    'phone.asks': { asks: [], total: 0 },
    'phone.project': null,
    'phone.plan': [],
    'phone.pause': { may: true, draft: true, live: false, paused: false, by: '', at: 0, budget: false },
  }, 'ask');
  await p.waitForSelector('.ak-go', { timeout: 5000 });
  assert.equal(await text(p, '.ak-by'), 'Book 10 demo calls');
  assert.equal(await text(p, '.ak-q'), 'Ready to start');
  assert.deepEqual(await p.locator('.ak-bar button').allInnerTexts(), ['Start']);
  await p.close();
});

test('the question page says what Start will begin: who leads, the steps and the budget', async () => {
  const p = await withHome(() => {}, {
    'phone.home': { space: 'Acme', needs: 0, asksApart: true, messages: 0, placeholder: 'Ask', cards: [{ id: 'g_draft', projectId: 'g_draft', n: 'Book 10 demo calls', word: true, num: 'Draft', of: '', st: '', now: '', draft: true }] },
    'phone.asks': { asks: [], total: 0 },
    'phone.pause': { may: true, draft: true, live: false, paused: false, by: '', at: 0, budget: false },
    'phone.project': { id: 'g_draft', n: 'Book 10 demo calls', lead: 'agent_nora', me: 'me', team: ['me', 'agent_nora'], overview: [], draft: true, leadName: 'Nora', budget: '$50' },
    'phone.plan': [{ id: 't1', t: 'Write the list' }, { id: 't2', t: 'Send the mails' }],
  }, 'ask');
  await p.waitForSelector('.ak-go', { timeout: 5000 });
  assert.match(await text(p, '.ak-by'), /Nora/);
  assert.deepEqual(await p.locator('.ak-plan li').allInnerTexts(), ['Write the list', 'Send the mails']);
  assert.match(await text(p, '.ak-body'), /Budget \$50/);
  await p.close();
});
