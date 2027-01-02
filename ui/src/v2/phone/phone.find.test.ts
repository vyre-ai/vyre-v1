// Find anything on the sample set, in a real browser through the shared harness at phone width.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';
import { closeBrowser, openSurface } from '../harness/browser.ts';

after(closeBrowser);

type Ev = { action?: Record<string, unknown>; open?: Record<string, unknown> };
type W = typeof globalThis & { __v2: { events: Ev[] } };

async function boot(start: string[] = [], theme: 'light' | 'dark' = 'light', width = 390): Promise<Page> {
  const s = await openSurface('phone', { view: 'find', start, theme, size: { width, height: width === 390 ? 844 : 932 } });
  await s.waitFor('.fd');
  return s.page as unknown as Page;
}
const opened = async (p: Page): Promise<Array<Record<string, unknown>>> => (await p.evaluate(() => (window as unknown as W).__v2.events)).flatMap((e) => (e.open ? [e.open] : []));

test('with nothing typed: three of each kind, by kind, with one field at the thumb', async () => {
  const p = await boot();
  assert.deepEqual(await p.locator('.fd h4').allInnerTexts(), ['Chats', 'Projects', 'Files', 'Tables', 'Apps', 'Keys and logins', 'Automations']);
  assert.equal(await p.locator('.row2.fr').count(), 3 + 3 + 3 + 3 + 3 + 1 + 3);
  assert.equal(await p.locator('input[data-in=find]').getAttribute('placeholder'), 'Find anything in Northwind');
  assert.equal(await p.locator('.at-top .cap').innerText(), 'Find anything');
  // projects, files and tables each carry their sign, as drawn
  assert.equal(await p.locator('.row2.fr .r2l .ic').count(), 9);
  await p.close();
});

test('typing finds by the start of a word, across kinds; nothing found says so', async () => {
  const p = await boot();
  await p.locator('input[data-in=find]').fill('da');
  await p.waitForFunction(() => document.querySelectorAll('.row2.fr').length > 0 && document.querySelectorAll('.row2.fr').length < 22);
  const names = await p.locator('.row2.fr b').allInnerTexts();
  assert.ok(names.includes('Daily report') && !names.includes('Email version 1'));
  assert.equal(await p.locator('input[data-in=find]').inputValue(), 'da');
  await p.locator('input[data-in=find]').fill('zzzz');
  await p.waitForSelector('.dim');
  assert.equal(await p.locator('.dim').innerText(), 'Nothing in Northwind is called that.');
  await p.close();
});

test('a result opens its thing: a project, a file, a table, a key, an automation', async () => {
  const p = await boot();
  await p.locator('.row2.fr', { hasText: 'Book 10 demo calls' }).click();
  await p.locator('input[data-in=find]').fill('pricing');
  await p.locator('.row2.fr', { hasText: 'pricing.md' }).click();
  await p.locator('input[data-in=find]').fill('');
  await p.waitForFunction(() => document.querySelectorAll('.row2.fr').length === 19);
  await p.locator('.row2.fr', { hasText: 'Leads' }).click();
  await p.locator('.row2.fr', { hasText: 'The Vault' }).click();
  await p.locator('.row2.fr', { hasText: 'Reply watcher' }).click();
  assert.deepEqual(await opened(p), [{ kind: 'project', id: 'calls' }, { kind: 'file', id: '5' }, { kind: 'table', id: 'Leads' }, { kind: 'vault' }, { kind: 'running' }]);
  await p.close();
});

test('start token find=<text> types it; both themes and widths draw without sideways scroll', async () => {
  const q = await boot(['find=lea']);
  assert.equal(await q.locator('input[data-in=find]').inputValue(), 'lea');
  assert.ok((await q.locator('.row2.fr b').allInnerTexts()).includes('Leads'));
  await q.close();
  for (const [theme, w] of [['light', 390], ['dark', 390], ['light', 430], ['dark', 430]] as const) {
    const p = await boot([], theme, w);
    assert.equal(await p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false);
    const unnamed = await p.locator('.v2-phone button, .v2-phone input').evaluateAll((n) => n.filter((x) => !(x.textContent ?? '').trim() && !x.getAttribute('aria-label') && !x.getAttribute('placeholder')).length);
    assert.equal(unnamed, 0);
    await p.close();
  }
});

test('Chats lists every chat, newest first; typing narrows; a press opens the chat', async () => {
  const s = await openSurface('phone', { view: 'find', start: ['chats'], size: { width: 390, height: 844 } });
  await s.waitFor('.fd');
  const p = s.page as unknown as Page;
  assert.equal(await p.locator('.at-top .cap').innerText(), 'Chats');
  assert.equal(await p.locator('input[data-in=find]').getAttribute('placeholder'), 'Search chats');
  assert.deepEqual(await p.locator('.row2.fr b').allInnerTexts(), ['Launch plan', 'Before: Repairing the printer', 'Sam Ortiz', 'Price list']);
  await p.locator('input[data-in=find]').fill('zzzz');
  await p.waitForSelector('.dim');
  assert.equal(await p.locator('.dim').innerText(), 'No chat is called that.');
  await p.locator('input[data-in=find]').fill('pri');
  await p.locator('.row2.fr', { hasText: 'Price list' }).click();
  assert.deepEqual(await opened(p), [{ kind: 'chat', id: 'ch_price' }]);
  await p.close();
});

for (const theme of ['light', 'dark'] as const)
  test(`the talk before this one is a small line under its chat, found by its own name and opened where it began, in ${theme}`, async () => {
    const p = await boot(['chats'], theme, theme === 'dark' ? 420 : 390);
    const shots = process.env['VYRE_SHOTS'];
    if (shots) await p.screenshot({ path: `${shots}/before-phone-${theme}.png` });
    const line = p.locator('.row2.bef');
    assert.ok((await line.boundingBox())!.height >= 44, 'a finger can press it');
    await p.locator('input[data-in=find]').fill('printer');
    await p.waitForFunction(() => document.querySelectorAll('.row2.fr').length === 1);
    await line.click();
    assert.deepEqual(await opened(p), [{ kind: 'chat', id: 'ch_launch', at: 'msg_printer' }]);
    await p.close();
  });

test("the words of the search field sit level with its icon, inside the box", async () => {
  for (const start of [["chats"], []]) {
    const p = await boot(start);
    const box = (s: string) => p.locator(s).evaluate((e) => { const r = e.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, mid: r.top + r.height / 2 }; });
    const [field, icon, input] = [await box(".cm"), await box(".cm-f .ic"), await box("input[data-in=find]")];
    assert.ok(Math.abs(icon.mid - input.mid) <= 2, `icon at ${icon.mid}, words at ${input.mid}`);
    assert.ok(input.top >= field.top && input.bottom <= field.bottom, "the words stay inside the box");
    await p.close();
  }
});

test("a name too long for one line stays inside its own row", async () => {
  const p = await boot(["chats"]);
  const spill = await p.locator(".row2.fr").first().evaluate((row) => {
    row.querySelector("b")!.textContent = "Why the invoice export breaks on long names and what to do about it";
    const r = row.getBoundingClientRect(), t = row.querySelector(".r2t")!.getBoundingClientRect();
    return Math.max(r.top - t.top, t.bottom - r.bottom);
  });
  assert.ok(spill <= 0, `the words stick out of the row by ${spill}px`);
  await p.close();
});
