// A message written in a chat with no connection stays there, says it goes out by itself, and goes out by itself when the line is back.
import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { closeOwn, withHome } from './tests/phone-kit.ts';

after(closeOwn);

type Win = { __net?: boolean; __now?: number; __failCode?: string; __surface: { update(n: { view?: string; id?: string }): void }; __acts: Array<{ name: string; input: { text?: string; key?: string; thread?: string } }> };
const tries = (p: Awaited<ReturnType<typeof withHome>>): Promise<Array<[string | undefined, string | undefined]>> =>
  p.evaluate(() => ((window as unknown as Win).__acts.filter((a) => a.name === 'phone.say').map((a) => [a.input.text, a.input.key]) as Array<[string | undefined, string | undefined]>));
const waitingShown = (p: Awaited<ReturnType<typeof withHome>>): Promise<boolean> =>
  p.evaluate(() => /No connection\. It sends by itself when you are back\./.test(document.querySelector('.ms-m[role="status"]')?.textContent ?? ''));

test('with no line the words stay in the chat and go out by themselves when the line is back', async () => {
  const p = await withHome(() => undefined, { 'session.me': { id: 'usr_me', name: 'Ana' } }, 'thread', 'calls:v3');
  await p.evaluate(() => void ((window as unknown as Win).__net = true));
  await p.fill('[data-in="draft"]', 'Back by six');
  await p.click('.cm [data-a="send"]');
  await p.waitForFunction(() => /No connection\. It sends by itself when you are back\./.test(document.querySelector('.ms-m[role="status"]')?.textContent ?? ''));
  assert.equal(await p.inputValue('[data-in="draft"]'), '');
  assert.equal(await p.locator('.cm-note').count(), 0, 'the words are not handed back to the box');
  assert.match(await p.locator('.ms.me').last().innerText(), /Back by six/);
  await p.evaluate(() => { (window as unknown as Win).__net = false; window.dispatchEvent(new Event('online')); });
  await p.waitForFunction(() => !document.querySelector('.ms-m[role="status"]'));
  const done = await tries(p);
  assert.equal(done.length, 2);
  assert.deepEqual(done[1], done[0]);
  assert.deepEqual(done[1]?.[0], 'Back by six');
  assert.equal(await p.locator('.cm-note').count(), 0);
});

test('if the line is still down when the phone tries again, the words keep waiting, and go out on the next time', async () => {
  const p = await withHome(() => undefined, { 'session.me': { id: 'usr_me', name: 'Ana' } }, 'thread', 'calls:v3');
  await p.evaluate(() => void ((window as unknown as Win).__net = true));
  await p.fill('[data-in="draft"]', 'Send the invoice');
  await p.click('.cm [data-a="send"]');
  await p.waitForFunction(() => /No connection\. It sends by itself when you are back\./.test(document.querySelector('.ms-m[role="status"]')?.textContent ?? ''));
  await p.evaluate(() => window.dispatchEvent(new Event('online')));
  await p.waitForFunction(() => (window as unknown as Win).__acts.filter((a) => a.name === 'phone.say').length >= 2);
  assert.equal(await waitingShown(p), true);
  await p.evaluate(() => { (window as unknown as Win).__net = false; window.dispatchEvent(new Event('online')); });
  await p.waitForFunction(() => !document.querySelector('.ms-m[role="status"]'));
  const done = await tries(p);
  assert.equal(done.length, 3);
  assert.equal(new Set(done.map((d) => d[1])).size, 1, 'every try is the same message');
});

test('a yes written with no line comes back to the box for a look when the line is back, instead of vanishing', async () => {
  const p = await withHome(() => undefined, { 'session.me': { id: 'usr_me', name: 'Ana' } }, 'thread', 'calls:v3');
  await p.evaluate(() => void (window.__net = true));
  await p.fill('[data-in="draft"]', 'Yes');
  await p.click('.cm [data-a="send"]');
  await p.waitForFunction(() => /No connection\. It sends by itself when you are back\./.test(document.querySelector('.ms-m[role="status"]')?.textContent ?? ''));
  assert.equal(await p.inputValue('[data-in="draft"]'), '');
  await p.evaluate(() => { window.__net = false; window.dispatchEvent(new Event('online')); });
  await p.waitForFunction(() => !document.querySelector('.ms-m[role="status"]'));
  assert.equal(await p.inputValue('[data-in="draft"]'), 'Yes', 'the words are back in the box');
  assert.match(await p.locator('.cm-note').innerText(), /Check this before sending/);
  assert.equal(await p.evaluate(() => window.__acts.filter((a) => a.name === 'phone.say').length), 1, 'a late yes is not sent without a look');
});

test('a message older than ten minutes comes back to the box and stops saying it will send itself', async () => {
  const p = await withHome(() => undefined, { 'session.me': { id: 'usr_me', name: 'Ana' } }, 'thread', 'calls:v3');
  await p.evaluate(() => { window.__now = 1000; window.__net = true; });
  await p.fill('[data-in="draft"]', 'Back by six');
  await p.click('.cm [data-a="send"]');
  await p.waitForFunction(() => /No connection\. It sends by itself when you are back\./.test(document.querySelector('.ms-m[role="status"]')?.textContent ?? ''));
  await p.evaluate(() => { window.__now = 1000 + 11 * 60_000; window.__net = false; window.dispatchEvent(new Event('online')); });
  await p.waitForFunction(() => !document.querySelector('.ms-m[role="status"]'));
  assert.equal(await p.inputValue('[data-in="draft"]'), 'Back by six');
  assert.match(await p.locator('.cm-note').innerText(), /back to the box/i);
  assert.equal(await p.evaluate(() => window.__acts.filter((a) => a.name === 'phone.say').length), 1);
});

test('a message written on Home with no line waits there and goes out by itself when the line is back', async () => {
  const p = await withHome(() => undefined, { 'session.me': { id: 'usr_me', name: 'Ana' } }, 'home', '');
  await p.evaluate(() => void (window.__net = true));
  await p.fill('[data-in="draft"]', 'Send the invoice');
  await p.click('.cm [data-a="send"]');
  await p.waitForFunction(() => /No connection\. It sends by itself when you are back\./.test(document.querySelector('.cm-note')?.textContent ?? ''));
  assert.equal(await p.inputValue('[data-in="draft"]'), '');
  assert.equal(await p.evaluate(() => window.__acts.filter((a) => a.name === 'phone.homeSay').length), 0);
  await p.evaluate(() => { window.__net = false; window.dispatchEvent(new Event('online')); });
  await p.waitForFunction(() => window.__acts.some((a) => a.name === 'phone.homeSay'));
  await p.waitForFunction(() => !document.querySelector('.cm-note'));
  const says = await p.evaluate(() => window.__acts.filter((a) => a.name === 'phone.homeSay').map((a) => [a.input.text, a.input.key]));
  assert.equal(says.length, 1);
  assert.equal(says[0]?.[0], 'Send the invoice');
  assert.equal(await p.inputValue('[data-in="draft"]'), '');
  assert.ok(await p.evaluate(() => window.__ev.some((e) => e.open?.kind === 'thread' && e.open?.id === 'c:v3')), 'the chat opens when it is in');
});

test('when the server refuses the waiting message on retry, the words come back to the box with the real reason', async () => {
  const p = await withHome(() => undefined, { 'session.me': { id: 'usr_me', name: 'Ana' } }, 'thread', 'calls:v3');
  await p.evaluate(() => void (window.__net = true));
  await p.fill('[data-in="draft"]', 'Check the numbers');
  await p.click('.cm [data-a="send"]');
  await p.waitForFunction(() => /No connection\. It sends by itself when you are back\./.test(document.querySelector('.ms-m[role="status"]')?.textContent ?? ''));
  await p.evaluate(() => { window.__net = false; window.__failCode = 'permission.denied'; window.dispatchEvent(new Event('online')); });
  await p.waitForFunction(() => !document.querySelector('.ms-m[role="status"]'));
  assert.equal(await p.inputValue('[data-in="draft"]'), 'Check the numbers');
  assert.match(await p.locator('.cm-note').innerText(), /access/i);
  assert.doesNotMatch(await p.locator('.cm-note').innerText(), /No connection/);
  assert.equal(await p.evaluate(() => window.__acts.filter((a) => a.name === 'phone.say').length), 2);
});


const flush = (p: Awaited<ReturnType<typeof withHome>>): Promise<void> =>
  p.evaluate(async () => {
    for (let i = 0; i < 6; i++) await Promise.resolve();
  });

test('a refused waiting message is kept for its chat when the person is on another screen', async () => {
  const p = await withHome(() => undefined, { 'session.me': { id: 'usr_me', name: 'Ana' } }, 'thread', 'calls:v3');
  await p.evaluate(() => void ((window as unknown as Win).__net = true));
  await p.fill('[data-in="draft"]', 'Check the numbers');
  await p.click('.cm [data-a="send"]');
  await p.waitForFunction(() => /No connection\. It sends by itself when you are back\./.test(document.querySelector('.ms-m[role="status"]')?.textContent ?? ''));
  await p.evaluate(() => (window as unknown as Win).__surface.update({ view: 'home', id: '' }));
  await p.waitForSelector('.hm');
  await p.evaluate(() => {
    (window as unknown as Win).__net = false;
    (window as unknown as Win).__failCode = 'permission.denied';
    window.dispatchEvent(new Event('online'));
  });
  await p.waitForFunction(() => (window as unknown as Win).__acts.filter((a) => a.name === 'phone.say').length >= 3);
  await flush(p);
  await p.evaluate(() => (window as unknown as Win).__surface.update({ view: 'thread', id: 'calls:v3' }));
  await p.waitForFunction(() => (document.querySelector('[data-in="draft"]') as HTMLTextAreaElement | null)?.value === 'Check the numbers');
  assert.match(await p.locator('.cm-note').innerText(), /access/i);
  assert.equal(await p.evaluate(() => (window as unknown as Win).__acts.filter((a) => a.name === 'phone.say').length), 3);
});

test('a late yes keeps its note when the person returns to the chat', async () => {
  const p = await withHome(() => undefined, { 'session.me': { id: 'usr_me', name: 'Ana' } }, 'thread', 'calls:v3');
  await p.evaluate(() => void ((window as unknown as Win).__net = true));
  await p.fill('[data-in="draft"]', 'Yes');
  await p.click('.cm [data-a="send"]');
  await p.waitForFunction(() => /No connection\. It sends by itself when you are back\./.test(document.querySelector('.ms-m[role="status"]')?.textContent ?? ''));
  await p.evaluate(() => (window as unknown as Win).__surface.update({ view: 'home', id: '' }));
  await p.waitForSelector('.hm');
  await p.evaluate(() => {
    (window as unknown as Win).__net = false;
    window.dispatchEvent(new Event('online'));
  });
  await flush(p);
  await p.evaluate(() => (window as unknown as Win).__surface.update({ view: 'thread', id: 'calls:v3' }));
  await p.waitForFunction(() => (document.querySelector('[data-in="draft"]') as HTMLTextAreaElement | null)?.value === 'Yes');
  assert.match(await p.locator('.cm-note').innerText(), /Check this before sending/);
});

test('a message older than ten minutes keeps its note when the person returns to the chat', async () => {
  const p = await withHome(() => undefined, { 'session.me': { id: 'usr_me', name: 'Ana' } }, 'thread', 'calls:v3');
  await p.evaluate(() => {
    (window as unknown as Win).__now = 1000;
    (window as unknown as Win).__net = true;
  });
  await p.fill('[data-in="draft"]', 'Back by six');
  await p.click('.cm [data-a="send"]');
  await p.waitForFunction(() => /No connection\. It sends by itself when you are back\./.test(document.querySelector('.ms-m[role="status"]')?.textContent ?? ''));
  await p.evaluate(() => (window as unknown as Win).__surface.update({ view: 'home', id: '' }));
  await p.waitForSelector('.hm');
  await p.evaluate(() => {
    (window as unknown as Win).__now = 1000 + 11 * 60_000;
    (window as unknown as Win).__net = false;
    window.dispatchEvent(new Event('online'));
  });
  await flush(p);
  await p.evaluate(() => (window as unknown as Win).__surface.update({ view: 'thread', id: 'calls:v3' }));
  await p.waitForFunction(() => (document.querySelector('[data-in="draft"]') as HTMLTextAreaElement | null)?.value === 'Back by six');
  assert.match(await p.locator('.cm-note').innerText(), /back to the box/i);
});

test('a message refused after the person left the chat keeps its note when they return', async () => {
  const p = await withHome(() => undefined, { 'session.me': { id: 'usr_me', name: 'Ana' } }, 'thread', 'calls:v3');
  type Held = Win & { __data: { act: (n: string, i: unknown) => Promise<unknown> }; __hold?: boolean; __held?: boolean; __release?: () => void };
  await p.evaluate(() => {
    const w = window as unknown as Held;
    const act = w.__data.act.bind(w.__data);
    w.__data.act = async (n: string, i: unknown) => {
      if (n === 'phone.say' && w.__hold) {
        w.__held = true;
        await new Promise<void>((r) => (w.__release = r));
        w.__failCode = 'permission.denied';
      }
      return act(n, i);
    };
  });
  await p.fill('[data-in="draft"]', 'Direct refusal');
  await p.evaluate(() => void ((window as unknown as Held).__hold = true));
  await p.click('.cm [data-a="send"]');
  await p.waitForFunction(() => (window as unknown as Held).__held === true);
  await p.evaluate(() => (window as unknown as Win).__surface.update({ view: 'home', id: '' }));
  await p.waitForSelector('.hm');
  await p.evaluate(() => (window as unknown as Held).__release?.());
  await flush(p);
  await p.evaluate(() => (window as unknown as Win).__surface.update({ view: 'thread', id: 'calls:v3' }));
  await p.waitForFunction(() => (document.querySelector('[data-in="draft"]') as HTMLTextAreaElement | null)?.value === 'Direct refusal');
  assert.match(await p.locator('.cm-note').innerText(), /access/i);
  assert.equal(await p.evaluate(() => (window as unknown as Win).__acts.filter((a) => a.name === 'phone.say').length), 1);
});
