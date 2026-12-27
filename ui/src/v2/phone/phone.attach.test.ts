// Adding a file to a chat on a phone: the plus, the file above the words, and what leaves the phone.
import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import type { Page } from 'playwright-core';
import { closeOwn, withHome } from './tests/phone-kit.ts';
import { maps } from './live.ts';

after(closeOwn);

type Act = { name: string; input: { text?: string; thread?: string; files?: unknown[] } };
type Win = { __pick: string[]; __fail?: string; __acts: Array<{ name: string; input: { text?: string; thread?: string; files?: File[] } }> };
const chat = (): Promise<Page> => withHome(() => undefined, {}, 'thread', 'calls:v3');
const choose = async (p: Page, ...names: string[]): Promise<void> => {
  await p.evaluate((n) => void ((window as unknown as Win).__pick = n), names);
  await p.click('.cm [data-a="plus"]');
  await p.waitForSelector('.cm .v-chip');
};
const said = (p: Page): Promise<Act[]> => p.evaluate(() => (window as unknown as Win).__acts.filter((a) => /say/i.test(a.name)).map((a) => ({ name: a.name, input: { ...a.input, files: a.input.files?.map((f) => f.name) } })));
const chips = (p: Page): Promise<string[]> => p.locator('.cm .v-chip > span').allInnerTexts();

test('a chosen file waits above the words, and Send takes it with them', async () => {
  const p = await chat();
  await choose(p, 'notes.txt', 'plan.pdf');
  assert.deepEqual(await chips(p), ['notes.txt', 'plan.pdf']);
  await p.fill('[data-in="draft"]', 'Read these');
  await p.click('.cm [data-a="send"]');
  await p.waitForFunction(() => !document.querySelector('.cm .v-chip'));
  const sent = await said(p);
  assert.deepEqual(sent.map((a) => [a.name, a.input.thread, a.input.text, a.input.files]), [['phone.say', 'calls:v3', 'Read these', ['notes.txt', 'plan.pdf']]]);
  assert.equal(await p.inputValue('[data-in="draft"]'), '');
});

test('files with no words can be sent, and one can be taken off first', async () => {
  const p = await chat();
  await choose(p, 'a.txt', 'b.txt');
  await p.click('.cm [aria-label="Remove a.txt"]');
  assert.deepEqual(await chips(p), ['b.txt']);
  await p.click('.cm [data-a="send"]');
  await p.waitForFunction(() => !document.querySelector('.cm .v-chip'));
  assert.deepEqual((await said(p)).map((a) => a.input.files), [['b.txt']]);
});

test('when it does not go, the words and the files stay and the reason is said', async () => {
  const p = await chat();
  await choose(p, 'notes.txt');
  await p.fill('[data-in="draft"]', 'Read this');
  await p.evaluate(() => void ((window as unknown as Win).__fail = 'Couldn\u2019t reach Vyre.'));
  await p.click('.cm [data-a="send"]');
  await p.waitForSelector('.cm-note');
  assert.equal(await p.innerText('.cm-note'), 'Couldn\u2019t reach Vyre. Your words and files are still here.');
  assert.deepEqual(await chips(p), ['notes.txt']);
  assert.equal(await p.inputValue('[data-in="draft"]'), 'Read this');
});

test('from Home a file goes to your Assistant and that chat opens', async () => {
  const p = await withHome(() => undefined);
  await choose(p, 'notes.txt');
  await p.click('.cm [data-a="send"]');
  await p.waitForFunction(() => !document.querySelector('.cm .v-chip'));
  assert.deepEqual((await said(p)).map((a) => [a.name, a.input.files]), [['phone.homeSay', ['notes.txt']]]);
});

test('on a real server the files are stored first and go on the message, from a chat and from Home', async () => {
  const calls: string[] = [];
  const answers: Record<string, unknown> = { 'threads.get': { thread: {} }, 'files.tree': { roots: [{ key: 'personal', folderId: 'p' }] }, 'files.list': { folders: [{ name: 'Chat uploads', folderId: 'up' }] } };
  const client = { call: async (cap: string) => (calls.push(cap), answers[cap] ?? { file: { fileId: `f${calls.filter((c) => c === 'files.create').length}` } }) };
  for (const [name, input] of [['phone.say', { thread: 'c:thr_1', text: 'Read', key: 'k1' }], ['phone.homeSay', { text: 'Read', key: 'k2' }]] as const) {
    const sent = (await maps.act![name]!.input!({ ...input, files: [new File(['abc'], 'a.txt')] }, undefined as never, client as never)) as { attachments?: string[] };
    assert.equal(sent.attachments?.length, 1, name);
  }
  assert.equal(calls.filter((c) => c === 'files.create').length, 2);
});

test('a file that was sent opens when it is pressed', async () => {
  const sent = { project: { id: 'calls', n: '' }, thread: { id: 'v3', n: 'Chat', who: [], people: [] }, messages: [{ k: 'm', id: 'm1', by: 'jordan', at: '', t: '', files: [{ id: 'fil_1', name: 'plan.pdf', meta: '12 KB' }] }] };
  const p = await withHome(() => undefined, { 'phone.thread': sent }, 'thread', 'calls:v3');
  await p.click('button.ms-file');
  const seen = await p.evaluate(() => (window as unknown as { __ev: { open?: { kind: string; id: string } }[] }).__ev.flatMap((e) => (e.open ? [[e.open.kind, e.open.id]] : [])));
  assert.deepEqual(seen, [['file', 'fil_1']]);
});

test('the reason it did not go stands above the box, not on it, however tall the box is', async () => {
  const p = await chat();
  await choose(p, 'notes.txt', 'plan.pdf');
  await p.fill('[data-in="draft"]', 'one\ntwo\nthree\nfour');
  await p.evaluate(() => void ((window as unknown as Win).__fail = 'Couldn\u2019t reach Vyre.'));
  await p.click('.cm [data-a="send"]');
  await p.waitForSelector('.cm-note');
  const note = (await p.locator('.cm-note').boundingBox())!;
  const box = (await p.locator('.cm').boundingBox())!;
  assert.ok(note.y + note.height <= box.y, `the line ends at ${note.y + note.height}, the box starts at ${box.y}`);
});
