// Behaviour of the phone's Home on its sample set, in a real browser through the shared harness, at phone width.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { closeBrowser } from '../harness/browser.ts';
import { boot, closeOwn, opened, text, withHome } from './tests/phone-kit.ts';

after(async () => {
  await closeBrowser();
  await closeOwn();
});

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
