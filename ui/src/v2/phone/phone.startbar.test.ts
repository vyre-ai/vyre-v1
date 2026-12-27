// @reads /ui/src/v2/composer.css /ui/src/v2/file-chips.css /ui/src/v2/phone/phone.css
// Start above the message box on a phone can be pressed, however tall the box is. In a real browser, with the box's own styles.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { Page } from 'playwright-core';
import { closeOwn, withHome } from './tests/phone-kit.ts';
import type { Ev } from './tests/phone-kit.ts';

after(closeOwn);

type Win = { __pick: string[]; __fail?: string; __ev: Ev[]; __acts: Array<{ name: string }> };
const css = (name: string): string => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');
const chat = {
  project: { id: 'gol_1', n: 'Fill the Lab' },
  thread: { id: 'th1', n: 'Main chat', who: ['agent_nora'], line: '', at: '', st: 'active', q: '', asks: [], live: null, only: null },
  messages: Array.from({ length: 14 }, (_, i) => ({ k: 'm', by: 'agent_nora', at: '', t: `Message ${i + 1}` })),
  drafts: { gol_1: [] },
};

async function open(width: number, height: number): Promise<Page> {
  const p = await withHome(() => undefined, { 'phone.thread': chat }, 'thread', 'gol_1:th1');
  await p.setViewportSize({ width, height });
  // the shared styles come before the phone's own, as in the product
  await p.evaluate(([shared, w, h]) => {
    const first = document.createElement('style');
    first.textContent = shared as string;
    document.head.prepend(first);
    const host = document.getElementById('host')!;
    host.classList.add('v2');
    host.style.width = `${w}px`;
    host.style.height = `${h}px`;
  }, [css('composer.css') + css('file-chips.css'), width, height] as const);
  await p.waitForSelector('.gdl [data-a="goalstart"]');
  return p;
}
const boxOf = async (p: Page, sel: string): Promise<{ x: number; y: number; width: number; height: number }> => (await p.locator(sel).boundingBox())!;
const above = async (p: Page, upper: string, lower: string): Promise<void> => {
  const [a, b] = [await boxOf(p, upper), await boxOf(p, lower)];
  assert.ok(a.y + a.height <= b.y, `${upper} ends at ${a.y + a.height}, ${lower} starts at ${b.y}`);
};
const press = async (p: Page): Promise<void> => {
  await p.click('.gdl [data-a="goalstart"]');
  assert.ok(await p.evaluate(() => (window as unknown as Win).__acts.some((a) => a.name === 'phone.goalStart') || (window as unknown as Win).__ev.some((e) => e.action?.['type'] === 'start')), 'the press reached Start');
};

for (const [width, height] of [[420, 900], [320, 640]] as const) {
  test(`Start above the message box can be pressed at ${width} wide`, async () => {
    const p = await open(width, height);
    await above(p, '.gdl', '.cm');
    await press(p);
    await p.close();
  });

  test(`Start stays above a box with files and many lines at ${width} wide`, async () => {
    const p = await open(width, height);
    await p.evaluate(() => void ((window as unknown as Win).__pick = ['notes.txt', 'plan.pdf']));
    await p.click('.cm [data-a="plus"]');
    await p.waitForSelector('.cm .v-chip');
    await p.fill('[data-in="draft"]', 'one\ntwo\nthree\nfour\nfive\nsix');
    await above(p, '.gdl', '.cm');
    await press(p);
    await p.close();
  });
}

test('the last message ends above the draft line', async () => {
  const p = await open(320, 640);
  await p.evaluate(() => {
    const s = document.querySelector('.at.thr')!;
    s.scrollTop = s.scrollHeight;
  });
  await above(p, '.thr .ms >> nth=-1', '.gdl');
  await p.close();
});

test('why words did not go stands above the draft line, not on it', async () => {
  const p = await open(420, 900);
  await p.fill('[data-in="draft"]', 'hello');
  await p.evaluate(() => void ((window as unknown as Win).__fail = 'Couldn\u2019t reach Vyre.'));
  await p.click('.cm [data-a="send"]');
  await p.waitForSelector('.cm-note');
  await above(p, '.cm-note', '.gdl');
  await p.close();
});
