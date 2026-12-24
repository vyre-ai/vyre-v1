// Settings on the sample set, in a real browser through the shared harness at phone width: sentences, a sheet for each part, choices in place.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';
import { closeBrowser, openSurface } from '../harness/browser.ts';

after(closeBrowser);

type Ev = { action?: Record<string, unknown>; open?: Record<string, unknown> };
type W = typeof globalThis & { __v2: { events: Ev[] } };

async function boot(start: string[] = [], theme: 'light' | 'dark' = 'light', width = 390): Promise<Page> {
  const s = await openSurface('phone', { view: 'settings', start, theme, size: { width, height: width === 390 ? 844 : 932 } });
  await s.waitFor('.sen');
  return s.page as unknown as Page;
}
const events = (p: Page): Promise<Ev[]> => p.evaluate(() => (window as unknown as W).__v2.events);
const opened = async (p: Page): Promise<Array<Record<string, unknown>>> => (await events(p)).flatMap((e) => (e.open ? [e.open] : []));
const actions = async (p: Page): Promise<Array<Record<string, unknown>>> => (await events(p)).flatMap((e) => (e.action ? [e.action] : []));
const text = (p: Page, sel: string): Promise<string> => p.locator(sel).first().innerText();
const sen = async (p: Page, n: number): Promise<string> => (await p.locator('.sen').nth(n).innerText()).replace(/\s+/g, ' ');

test('the page: Northwind and You, the desktop\'s sentences, 17 px, every pressable word a button with a name', async () => {
  const p = await boot();
  assert.deepEqual(await p.locator('.se-hd').allInnerTexts(), ['Northwind', 'You']);
  assert.equal(await p.locator('.sen').count(), 11);
  assert.equal(await sen(p, 0), 'Runs on Studio Mac mini and Jordan’s MacBook. Both fine.');
  assert.equal(await sen(p, 3), 'Sends email through Resend, texts through Twilio, speaks with ElevenLabs, takes payments with Stripe (its key expires in 6 days).');
  assert.equal(await sen(p, 7), 'You are Jordan Lee, signed in on this phone and a Mac.');
  assert.equal(await p.locator('.sen').first().evaluate((n) => getComputedStyle(n).fontSize), '17px');
  assert.equal(await p.locator('.w[role=button][tabindex="0"]').count() > 15, true);
  assert.equal(await p.locator('.w.am').innerText(), 'expires in 6 days');
  assert.equal(await text(p, '.at-top .cap'), 'Settings');
  await p.close();
});

test('a word opens the sheet for that part; Done closes it', async () => {
  const p = await boot();
  await p.locator('.w', { hasText: 'this disk' }).first().click();
  assert.equal(await text(p, '.bs-h b'), 'Storage and backup');
  assert.match(await text(p, '.bs-body'), /Files are kept on Studio Mac mini disk, 96 GB free\./);
  await p.locator('button[aria-label=Done]').click();
  assert.equal(await p.locator('.bs').count(), 0);
  for (const [word, title] of [['Claude Work', 'AI accounts'], ['audit log', 'Audit log'], ['3 people', 'Team'], ['this phone', 'Security'], ['Resend', 'Email and texts'], ['the first send of something new', 'Approvals'], ['Studio Mac mini', 'Computers'], ['Northwind', 'Northwind'], ['Jordan Lee', 'Profile'], ['email after 20 minutes', 'Notifications']] as const) {
    await p.locator('.w', { hasText: word }).first().click();
    assert.equal(await text(p, '.bs-h b'), title, word);
    await p.locator('button[aria-label=Done]').click();
  }
  await p.close();
});

test('a word inside the sheet opens its choices in place; the choice changes the sentence on the page behind', async () => {
  const p = await boot();
  assert.match(await sen(p, 1), /backs up every night to Backblaze B2\./);
  await p.locator('.w', { hasText: 'this disk' }).first().click();
  await p.locator('.bs-body .w', { hasText: 'Backblaze B2' }).click();
  assert.equal(await text(p, '.bs-h b'), 'Backs up every night to');
  assert.deepEqual(await p.locator('.bs-body .row2 b').allInnerTexts(), ['Backblaze B2', 'Studio Mac mini disk']);
  assert.equal(await p.locator('.row2.on b').innerText(), 'Backblaze B2');
  await p.locator('.row2', { hasText: 'Studio Mac mini disk' }).click();
  assert.equal(await text(p, '.bs-h b'), 'Storage and backup', 'back in the part');
  assert.match(await text(p, '.bs-body'), /Backs up every night to Studio Mac mini disk\./);
  assert.match(await sen(p, 1), /backs up every night to this disk\./);
  assert.deepEqual(await actions(p), [{ type: 'setting', id: 'k-back', value: 'Studio Mac mini disk' }]);
  await p.close();
});

test('a switch word flips: on, off', async () => {
  const p = await boot(['set=ai']);
  await p.waitForSelector('.bs');
  const w = p.locator('.bs-body .w', { hasText: /^on$/ }).first();
  assert.match(await text(p, '.bs-body'), /A goal stops at its budget: on\./);
  await w.click();
  await p.waitForFunction(() => /budget: off\./.test(document.querySelector('.bs-body')?.textContent ?? ''));
  assert.equal(await p.locator('.gauge').count(), 4);
  await p.close();
});

test('Email and texts: a row opens its page, with the key warning in amber; Renew takes the warning off the page behind', async () => {
  const p = await boot(['set=integrations']);
  await p.waitForSelector('.bs');
  assert.equal(await p.locator('.bs-body .row2').count(), 6);
  assert.match(await text(p, '.row2 >> nth=4'), /Payments\s+Stripe\s+Its key expires in 6 days/);
  await p.locator('.row2', { hasText: 'Payments' }).click();
  assert.equal(await text(p, '.bs-h b'), 'Payments');
  assert.match(await text(p, '.bs-body .ln.am'), /Its key expires in 6 days\. Renew/);
  await p.locator('.bs-body .w', { hasText: 'Renew' }).click();
  await p.waitForFunction(() => !document.querySelector('.bs-body .ln.am'));
  assert.doesNotMatch(await sen(p, 3), /expires/);
  await p.locator('.bs button[aria-label=Back]').click();
  assert.equal(await text(p, '.bs-h b'), 'Email and texts');
  await p.close();
});

test('Approvals: what is always asked, and how often agents check in as a word with its choices', async () => {
  const p = await boot(['set=permissions']);
  await p.waitForSelector('.bs');
  assert.deepEqual(await p.locator('.bs-body h4').allInnerTexts(), ['Always asked', 'How often agents check in']);
  await p.locator('.bs-body .w', { hasText: 'At milestones' }).click();
  assert.match(await text(p, '.bs-body'), /Every step\s+Agents check in before each step\./);
  assert.equal(await p.locator('.row2.on b').innerText(), 'At milestones');
  await p.locator('.row2', { hasText: 'Only when stuck' }).click();
  await p.waitForSelector('.bs-body .w');
  assert.match(await text(p, '.bs-body'), /Only when stuck/);
  await p.close();
});

test('start tokens open a part, a sub page or the choices of a word; Customize leaves for its own screen', async () => {
  const a = await boot(['set=integrations', 'sub=int-pay']);
  assert.equal(await text(a, '.bs-h b'), 'Payments');
  await a.close();
  const b = await boot(['set=ai', 'choice=m-day']);
  assert.equal(await text(b, '.bs-h b'), 'Everyday work uses');
  assert.equal(await b.locator('.row2').count(), 4);
  await b.close();
  const c = await boot();
  await c.locator('.w', { hasText: 'you set it' }).click();
  assert.deepEqual(await opened(c), [{ kind: 'customize' }]);
  await c.locator('button[aria-label=Back]').click();
  assert.deepEqual((await opened(c)).at(-1), { kind: 'back' });
  await c.close();
});

test('Settings draws in both themes at both widths without sideways scroll, every control named', async () => {
  for (const [theme, w] of [['light', 390], ['dark', 390], ['light', 430], ['dark', 430]] as const) {
    for (const start of [[], ['set=ai']]) {
      const p = await boot(start, theme, w);
      assert.equal(await p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false, `${theme} ${w}`);
      const unnamed = await p.locator('.v2-phone button').evaluateAll((n) => n.filter((x) => !(x.textContent ?? '').trim() && !x.getAttribute('aria-label')).length);
      assert.equal(unnamed, 0);
      await p.close();
    }
  }
});
