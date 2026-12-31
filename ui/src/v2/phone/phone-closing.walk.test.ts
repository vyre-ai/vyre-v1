// Promise: a phone sheet or menu closes by tap outside, its close control, Esc and Back without leaving the screen.
// @reads ./sheet.ts
// @reads ./index.ts
// @reads ./home.ts
// @reads ./chatmenu.ts
// @reads ./work-sheet.ts
// @reads ./settings.ts
// @reads ./skills.ts
// @reads ./project.ts
// @reads ./more.ts
import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { closeBrowser, openSurface, type OpenOptions, type Opened } from '../harness/browser.ts';
import { working } from './tests/writing-kit.ts';

test.after(closeBrowser);

const SIZE = { width: 390, height: 844 };
const settle = (s: Opened): Promise<unknown> => s.page.evaluate('new Promise((done) => setTimeout(done, 80))');
const shown = (s: Opened, sel: string): Promise<number> => s.page.evaluate<number>(`[...document.querySelectorAll(${JSON.stringify(sel)})].filter((e) => e.getClientRects().length).length`);
const tapAt = (s: Opened, x: number, y: number): Promise<void> => (s.page as unknown as { mouse: { click(x: number, y: number): Promise<void> } }).mouse.click(x, y);

interface Sheet { name: string; options: OpenOptions; opener: string; panel: string; shut: string; outside: [number, number] }
const SHEETS: Sheet[] = [
  { name: 'your menu', options: { view: 'home' }, opener: '[data-a="me"]', panel: '.hm-mm', shut: '.hm-mx', outside: [20, 800] },
  { name: 'the space menu', options: { view: 'home' }, opener: '[data-a="space"]', panel: '.hm-mm', shut: '.hm-mx', outside: [370, 800] },
  { name: 'the chat menu', options: { view: 'thread', id: 'calls:v3' }, opener: '[data-a="chatmenu"]', panel: '.bs', shut: '.bs [data-a="cmx"]', outside: [200, 12] },
  { name: 'a settings sheet', options: { view: 'settings' }, opener: '.w[data-a="setp"]', panel: '.bs', shut: '.bs [data-a="bsx"]', outside: [200, 12] },
  { name: 'a skill', options: { view: 'skills' }, opener: '.row2.kr', panel: '.bs', shut: '.bs [data-a="kx"]', outside: [200, 12] },
  { name: 'a project piece', options: { view: 'project', id: 'calls', start: ['tab=plan'] }, opener: '.pcr', panel: '.bs', shut: '.bs [data-a="piecex"]', outside: [200, 12] },
];

for (const p of SHEETS) {
  test(`${p.name} closes by a tap outside, its close control, Esc and Back`, async () => {
    const s = await openSurface('phone', { ...p.options, size: SIZE, touch: true });
    const at = await s.page.evaluate<string>('location.href');
    const open = async (): Promise<void> => {
      await settle(s);
      await s.waitFor(p.opener);
      await s.click(`${p.opener} >> nth=0`);
      await s.waitFor(p.panel);
      await settle(s);
    };
    const gone = async (how: string): Promise<void> => {
      await settle(s);
      assert.equal(await shown(s, `.v2 ${p.panel}`), 0, `${p.name} still open after ${how}`);
      assert.equal(await s.page.evaluate('location.href'), at, `${how} left the screen`);
      assert.equal(await s.page.evaluate<number>('history.state?.v2layer ?? 0'), 0, `${how} left a step behind in history`);
    };
    await open();
    await tapAt(s, ...p.outside);
    await gone('a tap outside');
    await open();
    await s.page.evaluate(`document.querySelector('.v2 ${p.shut}').click()`);
    await gone('its close control');
    await open();
    await s.page.evaluate("window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))");
    await gone('Esc');
    await open();
    await s.page.evaluate('history.back()');
    await gone('Back');
    await s.close();
  });
}

test("the sheet of an agent's work closes by a tap outside, Esc and Back", async () => {
  const { s, frame } = await working();
  await frame({ type: 'start', agentId: 'mira' });
  await frame({ type: 'thinking', text: 'Checking the list', thoughts: [{ at: 1, text: 'Checking the list' }] });
  for (const [how, act] of [
    ['a tap outside', () => tapAt(s, 200, 12)],
    ['Esc', () => s.page.evaluate("window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))")],
    ['Back', () => s.page.evaluate('history.back()')],
  ] as const) {
    await s.click('.wk-open');
    await s.advance(400);
    await s.waitFor('.wk-sheet');
    await act();
    await s.advance(600);
    await settle(s);
    assert.equal(await shown(s, '.v2 .wk-sheet'), 0, `still open after ${how}`);
  }
  await s.close();
});

// Mail and Running share one More menu; the harness has nothing behind it, so it is drawn here with a computer that can open everything
test('the More menu closes by a tap outside, its button, Esc and Back', async () => {
  const js = await build({
    stdin: { contents: `import { putMore } from './more.ts'; import { watchLayers } from '../layers.ts'; watchLayers(document); putMore(document.querySelector('#bar'), { kind: 'mail', surface: 'mail' }, () => () => undefined, () => {});`, resolveDir: path.dirname(fileURLToPath(import.meta.url)), loader: 'ts' },
    bundle: true, format: 'iife', write: false, platform: 'browser', target: 'es2022',
  });
  const browser = await chromium.launch({ args: ['--no-sandbox', '--disable-gpu'] });
  const page = await browser.newPage({ viewport: SIZE });
  await page.setContent('<!doctype html><body><div id="bar"></div></body>');
  await page.addScriptTag({ content: js.outputFiles[0]!.text });
  const button = page.locator('.x7-pmb');
  for (const [how, act] of [
    ['a tap outside', () => page.mouse.click(300, 800)],
    ['its button', () => button.click()],
    ['Esc', () => page.keyboard.press('Escape')],
    ['Back', () => page.evaluate('history.back()')],
  ] as const) {
    await button.click();
    await page.locator('.x7-pm').waitFor();
    await act();
    await page.locator('.x7-pm').waitFor({ state: 'detached', timeout: 2000 }).catch(() => assert.fail(`still open after ${how}`));
    assert.equal(await button.getAttribute('aria-expanded'), 'false');
  }
  await browser.close();
});
