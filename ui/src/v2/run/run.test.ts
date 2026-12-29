// Behaviour of the Automations surface on its sample set, in a real browser: the fourteen click-through checks of the README of the prototype. The laws, keyboard, escaping and two mounts are in run.laws.test.ts.
import test from 'node:test';
import assert from 'node:assert/strict';
import { actions, boot, opened, status, text } from './tests/run-kit.ts';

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
