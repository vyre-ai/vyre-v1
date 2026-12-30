// Goals that wait for this person on the phone: one to start, and one that missed its date. In a real browser.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { closeOwn, text, withHome } from './tests/phone-kit.ts';
import type { Ev } from './tests/phone-kit.ts';
import { projectOf } from '../shell/live.ts';
import { cardOf } from './live.ts';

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

const MAY = "Start also allows this without asking: Send anything to anyone. A new address or link still asks you first.";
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

const lateCard = LATE['phone.home'].cards[0]!;
const lateAs = (card: Record<string, unknown>, may = true) => ({ ...LATE, 'phone.home': { ...LATE['phone.home'], cards: [{ ...lateCard, ...card }] }, 'phone.pause': { ...LATE['phone.pause'], may } });
for (const [name, given, row] of [
  ['with a number', { st: 'Missed' }, /^4\s*of 10 calls$/],
  ['with a line', { st: 'Missed', series: [1, 2, 4] }, /^4\s*of 10 calls$/],
  ['without a number', { word: true, num: 'Missed', of: '' }, null],
] as const) {
  test(`a missed goal ${name} says it once on the phone, and still says it to someone who may not decide`, async () => {
    const p = await withHome(() => {}, lateAs(given));
    await p.waitForSelector('.pca');
    const all = await text(p, '[data-card=g_late]');
    assert.equal(all.match(/Missed/g)?.length, 1, all);
    if (row) assert.match((await text(p, '.pc-m')).trim(), row);
    else assert.equal(await p.locator('.pc-m').count(), 0, 'no empty row');
    await p.close();
    const other = await withHome(() => {}, lateAs(given, false));
    await other.waitForSelector('[data-card=g_late]');
    assert.equal((await text(other, '[data-card=g_late]')).match(/Missed/g)?.length, 1);
    await other.close();
  });
}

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

/* the goal as the server sends it, with the sentence it writes when a date passes, through the phone's own reading */
const DAY = 86_400_000;
const ended = (o: Record<string, unknown>, rest: string) => {
  const now = Date.now();
  return cardOf(projectOf({ id: 'g_late', projectId: 'g_late', title: 'Open the shop', status: 'missed', state: 'Missed', from: now - 3 * DAY, deadline: now - DAY, days: Array.from({ length: 14 }, () => 1), now: `Missed. ${rest} 0 of 0 tasks done. Used $0.00 and 2 turns.`, ...o })) as unknown as Record<string, unknown>;
};
for (const [name, given, rest, box] of [
  ['with a number', { progress: { value: 4, target: 10, tasks: 0, tasksDone: 0 }, finish: { kind: 'number', unit: 'calls', line: '10 calls' } }, 'Got to 4 of 10 calls by the deadline.', /^4\s*of 10$/],
  ['with stages', { stops: { done: 1, total: 2, what: 'stages' } }, '1 of 2 conditions met.', /^1 of 2 stages$/],
  ['with only days', {}, 'The number was never read.', null],
  ['with nothing to count', { from: undefined, days: undefined }, '', null],
] as const) {
  test(`a missed goal ${name}, as the server sends it, says it once on Home and on its question page`, async () => {
    const card = ended(given, rest);
    const home = await withHome(() => {}, lateAs(card));
    await home.waitForSelector('.pca');
    const all = await text(home, '[data-card=g_late]');
    assert.equal(all.match(/Missed/g)?.length, 1, all);
    assert.doesNotMatch(all, /tasks done/);
    await home.close();
    const other = await withHome(() => {}, lateAs(card, false));
    await other.waitForSelector('[data-card=g_late]');
    assert.match(await text(other, '[data-card=g_late]'), /Missed\. .*tasks done/s, 'who may not decide still reads how it ended');
    await other.close();
    const p = await withHome(() => {}, lateAs(card), 'ask');
    await p.waitForSelector('.ak-go');
    const page = await text(p, '.ak-body');
    assert.equal(page.match(/Missed/g)?.length, 1, page);
    if (box) assert.match((await text(p, '.ak-ev')).trim(), box);
    else assert.equal(await p.locator('.ak-ev').count(), 0, 'no box that says nothing of how far it got');
    await p.close();
  });
}
