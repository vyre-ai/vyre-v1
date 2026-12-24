// Behaviour of the Automations surface on its sample set, in a real browser through the shared harness (ui/src/v2/harness/browser.ts).
// Fourteen click-through checks of the prototype's own README, then the laws that touch this surface (L55, L59), keyboard, escaping and two mounts.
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
type W = typeof globalThis & { __v2: { events: Ev[]; surface: { say?(t: string): boolean; hint?(): string; unmount(): void } }; __X: { mount: (el: HTMLElement, c: object) => { unmount(): void }; createSampleProvider: (s: unknown) => { get: (q: string, i?: unknown) => Promise<unknown>; watch: (q: string, i: unknown, on: (v: unknown) => void) => () => void }; sample: unknown } };

async function boot(view: string, id?: string, start: string[] = [], theme: 'light' | 'dark' = 'light', width = 900): Promise<Page> {
  const s = await openSurface('run', { view, ...(id ? { id } : {}), start, theme, size: { width, height: 1100 } });
  await s.waitFor('.rn-page, .rn-lp, .rn-ppage');
  return s.page as unknown as Page;
}
const events = (p: Page): Promise<Ev[]> => p.evaluate(() => (window as unknown as W).__v2.events);
const actions = async (p: Page): Promise<Array<Record<string, unknown>>> => (await events(p)).flatMap((e) => (e.action ? [e.action] : []));
const opened = async (p: Page): Promise<Array<Record<string, unknown>>> => (await events(p)).flatMap((e) => (e.open ? [e.open] : []));
const text = (p: Page, sel: string): Promise<string> => p.locator(sel).first().innerText();
const status = (p: Page): Promise<string> => text(p, '[data-status]');

/** A page of its own for what the shared harness cannot do: a second mount, or data the sample does not hold. */
async function special(body: (X: W['__X'], el: HTMLElement) => void): Promise<Page> {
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

test('1. the board says how many run', async () => {
  const p = await boot('board');
  assert.equal(await status(p), '21 running. All fine.');
  assert.equal(await p.locator('.rn-row').count(), 21);
  assert.match(await text(p, '[data-read]'), /Today 07:00.*Spend check.*Sign-in error/s);
  await p.close();
});

test('2. a row opens in place to its last five runs and three icons', async () => {
  const p = await boot('board');
  await p.locator('.rn-row[data-id=dr] .rn-main').click();
  const row = p.locator('.rn-row[data-id=dr]');
  assert.equal(await row.locator('.rn-run').count(), 5);
  for (const n of ['Open', 'Pause', 'Run']) assert.equal(await row.locator(`button[aria-label=${n}][title=${n}]`).count(), 1, n);
  await p.locator('.rn-row[data-id=dr] .rn-main').click();
  assert.equal(await p.locator('.rn-row[data-id=dr] .rn-run').count(), 0);
  await p.close();
});

test('3. Pause and Resume change the head sentence and tell the shell', async () => {
  const p = await boot('board');
  await p.locator('.rn-row[data-id=dr] .rn-main').click();
  await p.locator('.rn-row[data-id=dr] button[aria-label=Pause]').click();
  assert.match(await status(p), /^20 running, 1 paused\./);
  await p.locator('.rn-row[data-id=dr] button[aria-label=Resume]').click();
  assert.match(await status(p), /^21 running\./);
  const a = await actions(p);
  assert.deepEqual(a.map((x) => x['type']), ['pause', 'resume']);
  assert.equal(a[0]!['id'], 'dr');
  await p.close();
});

test('4. Run now starts it, shows Running, then puts the new line on top', async () => {
  const p = await boot('board', undefined, ['open=rw']);
  await p.locator('.rn-row[data-id=rw] button[aria-label=Run]').click();
  await p.waitForFunction(() => document.querySelector('.rn-row[data-id=rw] .rn-run .rn-rt')?.textContent === 'Today 13:46');
  assert.deepEqual((await actions(p)).map((x) => x['type']), ['run']);
  assert.equal(await p.locator('.rn-row[data-id=rw] button[aria-label=Run]:disabled').count(), 0);
  await p.close();
});

test('5. Add: the field understands a sentence, Start adds the row and says who runs it', async () => {
  const p = await boot('board', undefined, ['add']);
  const card = p.locator('.rn-add');
  assert.match(await card.innerText(), /Check our Google reviews every morning/);
  assert.match(await card.innerText(), /Watches\s+Google reviews/);
  assert.match(await card.innerText(), /Every morning 08:00/);
  await p.locator('[data-a=addgo]').click();
  assert.match(await text(p, '.rn-okl.top'), /Started\. Sage will run it tomorrow 08:00\./);
  assert.equal(await p.locator('.rn-row').count(), 22);
  assert.deepEqual((await actions(p)).map((x) => x['type']), ['added']);
  await p.close();
});

test('6. A When and Then sentence is read into two parts', async () => {
  const p = await boot('board', undefined, ['whenthen']);
  const t = await text(p, '.rn-add');
  assert.match(t, /When a deal moves to Booked in HubSpot, Sage makes the invoice in Stripe/);
  assert.match(t, /Needs\s+HubSpot and Stripe are both learned/);
  await p.close();
});

test('7. A tick under the pointer fills the reading line', async () => {
  const p = await boot('board');
  await p.locator('.rn-tk[data-l=rr][data-i="3"]').hover();
  assert.match(await text(p, '[data-read]'), /Reply reader.*Read a thank you and filed it/s);
  assert.equal(await p.locator('.rn-tk.on').count(), 1);
  await p.close();
});

test('8. A group opens as a column of its automations, each with its last three runs', async () => {
  const p = await boot('project', 'ads');
  assert.equal(await text(p, '.rn-ph2'), 'Automations');
  assert.equal(await p.locator('.rn-prow').count(), 3);
  await p.locator('.rn-prow .rn-pm').first().click();
  assert.equal(await p.locator('.rn-pmore .rn-run').count(), 3);
  await p.close();
});

test('9. What leaves the surface: a group, an agent, the Vault, the activity ledger', async () => {
  const p = await boot('board');
  await p.locator('.rn-pn[data-a=proj]').first().click();
  await p.locator('.rn-ag .rn-who').first().dispatchEvent('click');
  await p.locator('button[aria-label=Activity]').click();
  const pv = await boot('project', 'ads', ['open=sc']);
  await pv.locator('button[data-a=vault]').click();
  assert.deepEqual(await opened(p), [{ kind: 'project', id: 'calls' }, { kind: 'agent', id: 'mira' }, { kind: 'ledger', id: 'all' }]);
  assert.deepEqual(await opened(pv), [{ kind: 'vault' }]);
  await p.close();
  await pv.close();
});

test('10. On an automation page a pressable word opens a menu and the sentence changes', async () => {
  const p = await boot('loop', 'fu');
  assert.match(await text(p, '.rn-ls'), /^When an email is sent, Mira waits 2 days, then follows up/);
  await p.locator('.rn-ls .rn-w').first().click();
  assert.equal(await p.locator('.rn-menu [role=menuitem]').count(), 2);
  await p.locator('.rn-menu [role=menuitem]', { hasText: 'a reply arrives' }).click();
  assert.match(await text(p, '.rn-ls'), /^When a reply arrives/);
  assert.equal(await p.locator('.rn-menu').count(), 0);
  assert.deepEqual((await actions(p)).map((x) => x['type']), ['step']);
  await p.close();
});

test('11. A step is named Exact or by the agent, and removing one can be undone', async () => {
  const p = await boot('loop', 'fu');
  const marks = await p.locator('.rn-lstep .rn-lm > :first-child').allInnerTexts();
  assert.deepEqual(marks, ['Exact', 'Exact', 'Exact', 'Exact', 'Mira']);
  assert.match(await text(p, '.rn-ss1'), /^5 steps\. 4 are exact; 1 is Mira’s judgement\.$/);
  await p.locator('.rn-lstep[data-i="1"] button[aria-label="Remove step 2"]').click();
  assert.equal(await p.locator('.rn-lstep').count(), 4);
  assert.match(await text(p, '.rn-un'), /^Removed “If there is no reply/);
  await p.locator('.rn-un button[aria-label=Undo]').click();
  assert.equal(await p.locator('.rn-lstep').count(), 5);
  await p.close();
});

test('12. Runs: a failed run opens step by step and Retry clears it', async () => {
  const p = await boot('loop', 'fu', ['failed']);
  assert.match(await text(p, '.rn-fnote'), /Stopped at step 2 today at 09:00/);
  assert.match(await text(p, '.rn-rd'), /Not reached/);
  assert.match(await text(p, '.rn-lrun .rn-rw'), /Failed/);
  await p.locator('.rn-fnote button[data-a=pretry]').click();
  await p.waitForFunction(() => !document.querySelector('.rn-fnote'));
  assert.deepEqual((await actions(p)).map((x) => x['type']), ['retry']);
  await p.close();
});

test('13. Test it shows, for each step, what it would do, and says nothing was sent', async () => {
  const p = await boot('loop', 'fu', ['test']);
  assert.match(await text(p, '.rn-tn'), /Nothing was sent or changed/);
  const lines = await p.locator('.rn-wd2').allInnerTexts();
  assert.equal(lines.length, 5);
  assert.match(lines[0]!, /^Skipped the wait\. It would wait 2 days\./);
  assert.match(lines[4]!, /Would draft/);
  await p.close();
});

test('14. Standing trouble is said once, with what to do: the limit, the sleep, one cause, a stop', async () => {
  const p = await boot('board', undefined, ['limit']);
  assert.match(await status(p), /^20 running, 1 paused\. Nothing is lost\./);
  assert.match(await text(p, '.rn-note'), /reached its limit at 14:02/);
  await p.locator('[data-a=switch]').click();
  assert.match(await text(p, '.rn-okl.top'), /Running on ChatGPT Plus now/);
  assert.match(await status(p), /^21 running\./);
  await p.close();
  const s = await boot('board', undefined, ['slept']);
  assert.match(await text(s, '.rn-note'), /3 runs missed while this Mac slept; ran once at 08:12/);
  assert.equal(await s.locator('.rn-sl').count() > 0, true);
  await s.locator('.rn-nc').click();
  assert.match(await text(s, '.rn-note'), /Nothing was skipped/);
  await s.close();
  const c = await boot('board', undefined, ['cause']);
  assert.match(await text(c, '.rn-rep'), /Instantly now calls it Work email/);
  await c.close();
  const b = await boot('board', undefined, ['broke']);
  assert.match(await text(b, '.rn-note'), /Spend check failed twice/);
  await b.locator('[data-a=retry]').click();
  await b.waitForFunction(() => !document.querySelector('.rn-note'));
  assert.match(await text(b, '.rn-okl.top'), /Ran again at 13:46/);
  await b.close();
});

test('waiting block: each thing that waits says why and offers the one word that moves it', async () => {
  const p = await boot('board', undefined, ['resting']);
  assert.match(await status(p), /^21 running, 3 waiting\.$/);
  const t = await text(p, '.rn-rest');
  assert.match(t, /Send version 3: waiting for this Mac, 59 of 120 to go\./);
  assert.match(t, /Invoice run: scheduled for Friday 19 December, 09:00\./);
  assert.match(t, /Follow-up: budget reached, \$600 of \$600\./);
  await p.locator('[data-a=rest][data-v=raise]').click();
  assert.match(await text(p, '.rn-okl.top'), /budget raised to \$800/);
  assert.match(await status(p), /2 waiting/);
  assert.deepEqual((await actions(p)).map((x) => x['type']), ['raise']);
  await p.close();
});

test('L59: money shows once, as one total above zero, and opens by tool; no cost or time on a step', async () => {
  const p = await boot('loop', 'fu');
  assert.equal(await text(p, '.rn-sp'), '$38 this month');
  assert.equal(await p.locator('.rn-spr').count(), 0);
  await p.locator('.rn-sp').click();
  assert.match(await text(p, '.rn-spr'), /Instantly\s+\$38/);
  assert.equal(await p.locator('.rn-sc, .rn-sd').count(), 0);
  assert.doesNotMatch(await text(p, '.rn-lsteps'), /\bFree\b|cents|\d s\b/);
  await p.close();
  const q = await boot('loop', 'sp');
  assert.equal(await q.locator('.rn-sp, .rn-sph').count(), 0);
  assert.doesNotMatch(await text(q, '.rn-lh'), /\$/);
  await q.close();
});

test('L55: the words on screen are the common ones', async () => {
  const p = await boot('board');
  const all = (await p.locator('.v2-run').innerText()) + (await p.locator('[aria-label]').evaluateAll((n) => n.map((x) => x.getAttribute('aria-label')).join(' ')));
  assert.doesNotMatch(all, /\bloops?\b|\bresting\b|\bcapped\b|no model/i);
  assert.equal(await p.locator('button[aria-label="New automation"][title="New automation"]').count(), 1);
  const l = await boot('loop', 'fu');
  assert.deepEqual(await l.locator('.rn-tab').allInnerTexts(), ['Steps', 'Runs']);
  await p.close();
  await l.close();
});

test('text from data is text: a name with markup does not become markup', async () => {
  const p = await special((X, el) => {
    const data = X.createSampleProvider(X.sample);
    const get = data.get.bind(data);
    type Board = { loops: Array<{ n: string; tl: string; last: string; when: string }> };
    const evil = (b: Board): Board => {
      const e = '<img src=x onerror="window.pwned=1">';
      Object.assign(b.loops[0]!, { n: e, tl: e, last: e, when: e });
      return b;
    };
    (data as { get: unknown }).get = async (q: string, i?: unknown) => evil((await get(q, i)) as Board);
    const watch = data.watch.bind(data);
    (data as { watch: unknown }).watch = (q: string, i: unknown, on: (v: unknown) => void) => watch(q, i, (v: unknown) => on(evil(v as Board)));
    X.mount(el, { view: 'board', theme: 'light', start: ['open=dr'], data, onAction() {}, onOpen() {} });
  });
  await p.waitForSelector('.rn-row');
  assert.equal(await p.locator('#host img').count(), 0);
  assert.equal(await p.evaluate(() => (window as unknown as { pwned?: number }).pwned), undefined);
  assert.match(await text(p, '.rn-row[data-id=dr] .rn-nm'), /<img src=x onerror=/);
  await p.close();
});

test('two mounts of the same surface do not share state, and unmount lets go', async () => {
  const p = await special((X, el) => {
    const second = document.createElement('div');
    second.id = 'second';
    document.body.appendChild(second);
    const mk = (e: HTMLElement, theme: string): { unmount(): void } => X.mount(e, { view: 'board', theme, data: X.createSampleProvider(X.sample), onAction() {}, onOpen() {} });
    mk(el, 'light');
    (window as unknown as { two: { unmount(): void } }).two = mk(second, 'dark');
  });
  await p.waitForSelector('#second .rn-row');
  await p.locator('#host .rn-row[data-id=dr] .rn-main').click();
  await p.locator('#host .rn-row[data-id=dr] button[aria-label=Pause]').click();
  assert.equal(await p.locator('#second .rn-row.open').count(), 0);
  assert.match(await text(p, '#second [data-status]'), /^21 running/);
  assert.equal(await p.locator('#second[data-theme=dark]').count(), 1);
  await p.evaluate(() => (window as unknown as { two: { unmount(): void } }).two.unmount());
  assert.equal(await p.locator('#second *').count(), 0);
  await p.close();
});

test('the one composer: say() changes the open automation and the board, hint() names it', async () => {
  const p = await boot('loop', 'fu');
  const say = (t: string): Promise<boolean> => p.evaluate((x) => (window as unknown as W).__v2.surface.say!(x), t);
  assert.equal(await p.evaluate(() => (window as unknown as W).__v2.surface.hint!()), 'Ask or change Follow-up');
  assert.equal(await say('remove step 2'), true);
  assert.equal(await p.locator('.rn-lstep').count(), 4);
  assert.equal(await say('Wait 2 days, then if no reply, send the second email'), true);
  assert.equal(await p.locator('.rn-lstep').count(), 6);
  assert.equal(await say('pause'), true);
  assert.match(await text(p, '.rn-lh'), /Paused\. Resume\./);
  assert.equal(await say('what is the weather'), false);
  await p.close();
  const b = await boot('board');
  assert.equal(await b.evaluate(() => (window as unknown as W).__v2.surface.hint!()), 'Ask or change Automations');
  assert.equal(await b.evaluate(() => (window as unknown as W).__v2.surface.say!('Check our prices every morning')), true);
  assert.equal(await b.locator('.rn-add').count(), 1);
  await b.close();
});

test('keyboard: a step moves with the arrows on its grip, and the grip has a name', async () => {
  const p = await boot('loop', 'fu');
  const grip = p.locator('.rn-lstep[data-i="0"] .rn-grip');
  assert.match((await grip.getAttribute('aria-label')) ?? '', /^Move step 1\./);
  await grip.focus();
  await p.keyboard.press('ArrowDown');
  assert.match(await text(p, '.rn-lstep[data-i="1"] .rn-lt'), /^Wait 2 days/);
  assert.equal(await p.evaluate(() => (document.activeElement as HTMLElement).dataset['i']), '1');
  await p.close();
});

test('keyboard: tabbing through the board, a row is one stop; the face and the name are not stops of their own', async () => {
  const p = await boot('board');
  assert.equal(await p.locator('.rn-main [role=link], .rn-main [tabindex], .rn-row [data-a=agent]').count(), 0);
  const stops: string[] = [];
  for (let i = 0; i < 600; i++) {
    await p.keyboard.press('Tab');
    const s = await p.evaluate(() => {
      const a = document.activeElement as HTMLElement | null;
      if (!a || a === document.body) return 'body';
      const row = a.closest('.rn-row');
      return row ? `row:${row.getAttribute('data-id')}:${a.className}` : `other:${a.className || a.tagName}`;
    });
    if (s === "body" && stops.length > 5) break;
    stops.push(s);
  }
  const rows = stops.filter((s) => s.startsWith('row:'));
  const ids = rows.map((s) => s.split(':')[1]);
  assert.equal(new Set(ids).size, 21, 'every automation row is reached');
  assert.equal(ids.length, 21, 'once each');
  assert.ok(rows.every((s) => s.endsWith(':rn-main')), 'the one stop of a row is its main button');
  assert.ok(stops.some((s) => s.startsWith('other:rn-who')), 'an agent in the Agents list is a button you can reach');
  await p.keyboard.press('Shift+Tab');
  await p.keyboard.press('Enter');
  await p.close();
});

test('dark and light both draw; the host takes the theme', async () => {
  for (const theme of ['light', 'dark'] as const) {
    const p = await boot('board', undefined, [], theme);
    assert.equal(await p.locator(`.v2.v2-run[data-theme=${theme}]`).count(), 1);
    await p.close();
  }
});
