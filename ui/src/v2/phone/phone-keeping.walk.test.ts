// Promise: on the phone a typed line or name is never lost or sent by surprise, and a list is found where it was left.
// @reads ./index.ts
// @reads ./home.ts
// @reads ./chatmenu.ts
// @reads ./chat-panel.ts
// @reads ./sheet.ts
import test from 'node:test';
import assert from 'node:assert/strict';
import { closeBrowser, openSurface, type Opened } from '../harness/browser.ts';

test.after(closeBrowser);

const SIZE = { width: 390, height: 844 };
const settle = (s: Opened): Promise<unknown> => s.page.evaluate('new Promise((done) => setTimeout(done, 80))');
const shown = (s: Opened, sel: string): Promise<number> => s.page.evaluate<number>(`[...document.querySelectorAll(${JSON.stringify(sel)})].filter((e) => e.getClientRects().length).length`);
const tapAt = (s: Opened, x: number, y: number): Promise<void> => (s.page as unknown as { mouse: { click(x: number, y: number): Promise<void> } }).mouse.click(x, y);

const BOX = '.v2 textarea[data-in="draft"]';
const draft = (s: Opened): Promise<string> => s.page.evaluate<string>(`document.querySelector('${BOX}').value`);
const enter = async (s: Opened): Promise<void> => {
  await s.waitFor('textarea[data-in="draft"]');
  await s.fill('textarea[data-in="draft"]', 'one line');
  await s.press('textarea[data-in="draft"]', 'Enter');
  await settle(s);
};

test('Enter on a touch keyboard is a new line, and with a hardware keyboard it sends', async () => {
  const touch = await openSurface('phone', { view: 'thread', id: 'calls:v3', size: SIZE, touch: true });
  await enter(touch);
  assert.equal(await draft(touch), 'one line\n');
  assert.equal(await touch.page.evaluate(`document.querySelector('${BOX}').getAttribute('enterkeyhint')`), 'enter');
  await touch.close();
  const keys = await openSurface('phone', { view: 'thread', id: 'calls:v3', size: SIZE });
  await enter(keys);
  assert.equal(await draft(keys), '');
  await keys.close();
});

const NAME = '.bs input[data-in="cmname"]';
const renaming = async (): Promise<Opened> => {
  const s = await openSurface('phone', { view: 'thread', id: 'calls:v3', size: SIZE, touch: true });
  await s.waitFor('[data-a="chatmenu"]');
  await s.click('[data-a="chatmenu"]');
  await s.waitFor('[data-a="cmact"][data-k="rename"]');
  await s.click('[data-a="cmact"][data-k="rename"]');
  await s.waitFor('.bs input[aria-label="Name"]');
  await s.fill(NAME, 'Dental follow ups');
  await settle(s);
  return s;
};
const saved = async (s: Opened): Promise<boolean> => (await s.calls()).some((c) => c.kind === 'act' && JSON.stringify(c).includes('Dental follow ups'));

for (const [how, act] of [
  ['Enter', (s: Opened) => s.press(NAME, 'Enter')],
  ['a tap outside', (s: Opened) => tapAt(s, 200, 12)],
  ['Back', (s: Opened) => s.page.evaluate('history.back()')],
] as const) {
  test(`in Rename, ${how} saves the typed name`, async () => {
    const s = await renaming();
    await act(s);
    await settle(s);
    assert.equal(await saved(s), true);
    // Enter does what Save does, and Save stays on the sheet to say so
    if (how !== 'Enter') assert.equal(await shown(s, '.v2 .bs'), 0);
    await s.close();
  });
}

test('in Rename, Esc leaves the name as it was', async () => {
  const s = await renaming();
  await s.press(NAME, 'Escape');
  await settle(s);
  assert.equal(await saved(s), false);
  assert.equal(await shown(s, '.v2 .bs'), 0);
  await s.close();
});

const SHORT = { width: 390, height: 360 };
const rows = "document.querySelector('.v2 .scr, .v2 .at, .v2 .ak-body')";
const go = async (s: Opened, view: string, id = ''): Promise<void> => {
  await s.page.evaluate(`window.__v2.surface.update({ view: ${JSON.stringify(view)}, id: ${JSON.stringify(id)} })`);
  await settle(s);
};
for (const [name, view, id, start] of [['Home', 'home', '', []], ['Chats', 'find', 'chats', ['chats']], ['the project list', 'threads', 'calls', ['list']], ['Find', 'find', '', []], ['Mail', 'mail', '', []]] as const) {
  test(`coming back to ${name} keeps the place in the list`, async () => {
    const s = await openSurface('phone', { view, ...(id ? { id } : {}), start: [...start], size: SHORT, touch: true });
    await settle(s);
    const left = await s.page.evaluate<number>(`(${rows}.scrollTop = 60, ${rows}.scrollTop)`);
    assert.ok(left > 0, `${name} is too short to scroll`);
    await go(s, 'thread', 'calls:v3');
    await go(s, view, id);
    assert.equal(await s.page.evaluate<number>(`${rows}.scrollTop`), left);
    await s.close();
  });
}
