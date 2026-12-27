// The controls of the phone's Home: the box you write in, the list under your picture, names for every button, and both looks.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { closeBrowser } from '../harness/browser.ts';
import { actions, boot, closeOwn, opened, text, withHome } from './tests/phone-kit.ts';
import type { W } from './tests/phone-kit.ts';

after(async () => {
  await closeBrowser();
  await closeOwn();
});

test('the composer: Send appears with text, Enter sends, the shell hears it', async () => {
  const p = await boot();
  assert.equal(await p.locator('.cm.has').count(), 0);
  await p.locator('[data-in=draft]').fill('Make me a dashboard for Stripe');
  assert.equal(await p.locator('.cm.has').count(), 1);
  await p.locator('[data-in=draft]').press('Enter');
  assert.deepEqual(await actions(p), [{ type: 'say', text: 'Make me a dashboard for Stripe' }]);
  assert.equal(await p.locator('[data-in=draft]').inputValue(), '');
  assert.equal(await p.evaluate(() => (window as unknown as W).__v2.surface.say!('Add my Stripe revenue')), true);
  await p.close();
});

test('the writing box draws no square frame inside its round shape; a button reached by keyboard still shows its ring', async () => {
  const p = await withHome(() => {});
  const outline = (sel: string): Promise<string> => p.locator(sel).evaluate((el) => getComputedStyle(el).outlineStyle);
  await p.locator('.cm textarea').click();
  assert.equal(await outline('.cm textarea'), 'none');
  await p.keyboard.press('Tab');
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
  assert.deepEqual(rows.filter((x) => x !== 'Mail'), ['New project', 'Your agents', 'Team', 'Settings', 'Account', 'Report a problem']);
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

// sign out, Away and your Spaces are on the account sheet: without this line nothing opens it
test('Account under your initial opens the account sheet', async () => {
  const p = await boot();
  await p.locator('button[aria-label=You]').click();
  await p.getByRole('menuitem', { name: 'Account' }).click();
  assert.equal(await p.getByRole('menu').count(), 0);
  assert.deepEqual(await opened(p), [{ kind: 'spaces' }]);
  await p.close();
});

test('New project under your initial starts the sentence in the box, ready to name it', async () => {
  const p = await boot();
  await p.locator('button[aria-label=You]').click();
  await p.getByRole('menuitem', { name: 'New project' }).click();
  assert.equal(await p.locator('[data-in=draft]').inputValue(), 'Start a project called ');
  assert.equal(await p.locator('[data-in=draft]').evaluate((e) => e === document.activeElement), true, 'the cursor is in the box');
  assert.equal(await p.getByRole('menu').count(), 0);
  await p.close();
});

