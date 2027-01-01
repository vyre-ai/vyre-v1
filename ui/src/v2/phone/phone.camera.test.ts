// Taking a picture from the camera, and choosing a file, on a phone: Home's camera button asks for one picture taken now, the plus for any files.
// A chat has no camera button: the plus opens the phone's own chooser, which takes a picture too.
import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import type { Page } from 'playwright-core';
import { closeOwn, withHome } from './tests/phone-kit.ts';

after(closeOwn);

type Act = { name: string; input: { text?: string; thread?: string; files?: Array<{ name: string; type: string }> } };
type Win = { __pick: string[]; __pickOpts: unknown[]; __acts: Act[] };
const chat = (real = false): Promise<Page> => withHome(() => undefined, {}, 'thread', 'calls:v3', real);
const home = (real = false): Promise<Page> => withHome(() => undefined, {}, 'home', '', real);
const chips = (p: Page): Promise<string[]> => p.locator('.cm .v-chip > span').allInnerTexts();
const sent = (p: Page): Promise<Array<[string | undefined, string | undefined, string[]]>> =>
  p.evaluate(() => ((window as unknown as Win).__acts.filter((a) => a.name === 'phone.say' || a.name === 'phone.homeSay').map((a) => [a.input.thread, a.input.text, (a.input.files ?? []).map((f) => f.name)]) as Array<[string | undefined, string | undefined, string[]]>));

test('the camera button asks for one picture from the back camera, and sends it with the words', async () => {
  const p = await home();
  await p.evaluate(() => void ((window as unknown as Win).__pick = ['garden.jpg']));
  await p.click('.cm [data-a="photo"]');
  await p.waitForSelector('.cm .v-chip');
  assert.deepEqual(await p.evaluate(() => (window as unknown as Win).__pickOpts), [{ accept: 'image/*', capture: 'environment' }]);
  assert.deepEqual(await chips(p), ['garden.jpg']);
  await p.fill('[data-in="draft"]', 'This one');
  await p.click('.cm [data-a="send"]');
  await p.waitForFunction(() => !document.querySelector('.cm .v-chip'));
  assert.deepEqual(await sent(p), [[undefined, 'This one', ['garden.jpg']]]);
});

test('the plus still chooses any file, and more than one', async () => {
  const p = await chat();
  await p.evaluate(() => void ((window as unknown as Win).__pick = ['notes.txt', 'plan.pdf']));
  await p.click('.cm [data-a="plus"]');
  await p.waitForSelector('.cm .v-chip');
  assert.deepEqual(await p.evaluate(() => (window as unknown as Win).__pickOpts), [{ multiple: true }]);
  assert.deepEqual(await chips(p), ['notes.txt', 'plan.pdf']);
});

type Chooser = { element(): Promise<{ evaluate<T>(fn: (e: Element) => T): Promise<T> }> | { evaluate<T>(fn: (e: Element) => T): Promise<T> } };
const inputOf = async (chosen: Chooser): Promise<{ accept: string | null; capture: string | null; multiple: boolean }> => {
  const el = await chosen.element();
  return el.evaluate((x) => ({ accept: x.getAttribute('accept'), capture: x.getAttribute('capture'), multiple: x.hasAttribute('multiple') }));
};

test('in a real browser the camera opens an image-only input that asks for the back camera', async () => {
  const p = await home(true);
  const camera = p.waitForEvent('filechooser');
  await p.click('.cm [data-a="photo"]');
  const chosen = await camera;
  assert.deepEqual(await inputOf(chosen), { accept: 'image/*', capture: 'environment', multiple: false });
  await chosen.setFiles({ name: 'garden.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('abc') });
  await p.waitForSelector('.cm .v-chip');
  assert.deepEqual(await chips(p), ['garden.jpg']);
  await p.click('.cm [data-a="send"]');
  await p.waitForFunction(() => !document.querySelector('.cm .v-chip'));
  const files = await p.evaluate(() => ((window as unknown as Win).__acts.filter((a) => a.name === 'phone.say' || a.name === 'phone.homeSay').map((a) => (a.input.files ?? []).map((f) => [f.name, f.type]))));
  assert.deepEqual(files, [[['garden.jpg', 'image/jpeg']]]);
});

test('in a real browser the plus opens a file input with no camera and any number of files', async () => {
  const p = await chat(true);
  const any = p.waitForEvent('filechooser');
  await p.click('.cm [data-a="plus"]');
  const chosen = await any;
  assert.deepEqual(await inputOf(chosen), { accept: '', capture: null, multiple: true });
});

test('a chat has no camera button, so its hint is read whole beside a face', async () => {
  const p = await chat();
  await p.waitForSelector('.cm [data-a="plus"]');
  assert.equal(await p.locator('.cm [data-a="photo"]').count(), 0);
});
