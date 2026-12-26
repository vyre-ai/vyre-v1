// Goals that wait for this person on the phone: one to start, and one that missed its date. In a real browser.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { closeOwn, text, withHome } from './tests/phone-kit.ts';
import type { Ev } from './tests/phone-kit.ts';

after(closeOwn);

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

const MAY = "Start also allows this without asking: Send anything to anyone.";
for (const view of ["home", "ask"]) {
  test(`beside Start stands what it allows, on the phone: ${view}`, async () => {
    const p = await withHome(() => {}, {
      "phone.home": { space: "Acme", needs: 0, asksApart: true, messages: 0, placeholder: "Ask", cards: [{ id: "g_draft", projectId: "g_draft", n: "Book 10 demo calls", word: true, num: "Draft", of: "", st: "", now: "", draft: true }] },
      "phone.asks": { asks: [], total: 0 },
      "phone.project": null,
      "phone.plan": [],
      "phone.pause": { may: true, draft: true, allows: ["Send anything to anyone"], live: false, paused: false, by: "", at: 0, budget: false },
    }, ...(view === "ask" ? ["ask"] as const : []));
    const at = view === "ask" ? ".ak-allows" : ".pca-start small";
    await p.waitForSelector(at, { timeout: 5000 });
    assert.equal(await text(p, at), MAY);
    await p.close();
  });
}

const LATE = {
  'phone.home': { space: 'Acme', needs: 0, asksApart: true, messages: 0, placeholder: 'Ask', cards: [{ id: 'g_late', projectId: 'g_late', n: 'Book 10 demo calls', num: '4', of: 'of 10 calls', st: '', now: '', missed: true }] },
  'phone.asks': { asks: [], total: 0 },
  'phone.pause': { may: true, missed: true, live: false, paused: false, by: '', at: 0, budget: false },
};

test('a goal that missed its date says so on Home, and opens the question page', async () => {
  const p = await withHome(() => {}, LATE);
  await p.waitForSelector('.pca');
  assert.equal(await p.locator('button[aria-label="1 needs you"]').count(), 1);
  assert.match(await text(p, '.pca'), /Missed its date/);
  await p.locator('button.pca').click();
  const went = await p.evaluate(() => (window as unknown as { __ev: Ev[] }).__ev.flatMap((e) => (e.open ? [e.open] : [])));
  assert.equal(went[0]?.['kind'], 'ask');
  assert.equal(went[0]?.['id'], 'missed:g_late');
  await p.close();
});

test('a missed goal is not offered to someone who may not change it', async () => {
  const p = await withHome(() => {}, { ...LATE, 'phone.pause': { ...LATE['phone.pause'], may: false } });
  await p.waitForSelector('[data-card=g_late]');
  assert.equal(await p.locator('.pca').count(), 0);
  await p.close();
});

test('the question page gives a missed goal a new date, picked in place', async () => {
  const p = await withHome(() => {}, LATE, 'ask');
  await p.waitForSelector('.ak-go', { timeout: 5000 });
  assert.equal(await text(p, '.ak-q'), 'Missed its date');
  assert.deepEqual(await p.locator('.ak-bar button').allInnerTexts(), ['New date', 'Close']);
  await p.getByRole('button', { name: 'New date' }).click();
  const day = p.getByLabel('New date');
  assert.match(await day.inputValue(), /^\d{4}-\d\d-\d\d$/, 'it starts on a day, a week ahead');
  for (const none of ['', '2001-01-01']) {
    await day.fill(none);
    await p.getByRole('button', { name: 'Save' }).click();
    assert.equal(await p.getByRole('button', { name: 'Save' }).count(), 1, 'no day, or one that has passed, is not sent');
  }
  await day.fill('2031-03-04');
  await p.getByRole('button', { name: 'Save' }).click();
  await p.waitForSelector('.ak-done');
  assert.match(await text(p, '.ak-done'), /It has a new date and goes on\./);
  await p.close();
});

test('closing a missed goal on the question page asks once first', async () => {
  const p = await withHome(() => {}, LATE, 'ask');
  await p.waitForSelector('.ak-go', { timeout: 5000 });
  await p.locator('.ak-bar').getByRole('button', { name: 'Close', exact: true }).click();
  assert.match(await text(p, '.ak-bar'), /can't be undone/);
  await p.getByRole('button', { name: 'Keep it' }).click();
  assert.deepEqual(await p.locator('.ak-bar button').allInnerTexts(), ['New date', 'Close']);
  await p.locator('.ak-bar').getByRole('button', { name: 'Close', exact: true }).click();
  await p.getByRole('button', { name: 'Close it' }).click();
  await p.waitForSelector('.ak-done');
  assert.match(await text(p, '.ak-done'), /It is closed\./);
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
