// Archive on a row of the Chats screen and of a project's threads, the archived rows at the foot, and the threads that fold.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { close, open, slide } from './tests/archive-kit.ts';

test.after(close);

const count = (p: import('playwright-core').Page, sel: string): Promise<number> => p.locator(sel).count();

for (const [list, id] of [['threads', 't1'], ['chats', 'c2']] as const) {
  test(`${list}: a slide shows Archive, which takes the row away and offers Undo`, async () => {
    const o = await open(list, 'short');
    const p = o.page;
    await slide(p, id);
    assert.equal(await count(p, `.sw.open[data-sw="${id}"]`), 1);
    assert.equal((await o.opened()).length, 0, 'a slide opens nothing');
    // the press that puts the row back opens nothing either
    await p.click(`.sw[data-sw="${id}"] > .row2`, { position: { x: 200, y: 20 } });
    assert.equal(await count(p, '.sw.open'), 0);
    assert.equal((await o.opened()).length, 0);

    await slide(p, id);
    await p.click(`.sw-act[data-id="${id}"]`);
    await p.waitForSelector('[data-a="cmundo"]');
    assert.equal(await count(p, `.sw[data-sw="${id}"]`), 0);
    assert.equal(await p.innerText('.sw-foot'), 'Archived, 3');
    assert.deepEqual(await o.acts(), [{ name: 'chatmenu.archive', input: { threadId: id } }]);

    await p.click('[data-a="cmundo"]');
    await p.waitForSelector(`.sw[data-sw="${id}"]`);
    assert.equal(await p.innerText('.sw-foot'), 'Archived, 2');
    assert.equal(await count(p, '.bs'), 0);
    assert.deepEqual((await o.acts()).at(-1), { name: 'chatmenu.unarchive', input: { threadId: id } });
    assert.deepEqual(o.errors, []);
  });

  test(`${list}: the keyboard reaches Archive; the foot line opens the archived rows, each brought back`, async () => {
    const o = await open(list, 'short');
    const p = o.page;
    await p.focus(`.sw[data-sw="${id}"] > .row2`);
    await p.keyboard.press('Tab');
    assert.equal(await p.evaluate(() => document.activeElement?.textContent), 'Archive');
    const shown = await p.locator(`.sw-act[data-id="${id}"]`).boundingBox();
    assert.ok(shown!.x + shown!.width <= 420.5, 'the button with the keyboard is on screen');
    await p.keyboard.press('Enter');
    await p.waitForSelector('[data-a="cmundo"]');
    await p.click('[data-a="cmx"].ak-go');
    assert.equal((await o.opened()).length, 0, 'Done stays on the list');

    assert.equal(await count(p, '.sw-back'), 0);
    await p.click('.sw-foot');
    assert.equal(await count(p, '.sw-back'), 3);
    await p.click(`.sw-back[data-id="${id}"]`);
    await p.waitForSelector(`.sw[data-sw="${id}"]`);
    assert.equal(await count(p, '.sw-back'), 2);
    // the last ones brought back: no line at all
    while (await count(p, '.sw-back')) {
      const before = await count(p, '.sw-back');
      await p.locator('.sw-back').first().click();
      await p.waitForFunction((n) => document.querySelectorAll('.sw-back').length < n, before);
    }
    assert.equal(await count(p, '.sw-foot'), 0);
    assert.deepEqual(o.errors, []);
  });

  test(`${list}: a refusal puts the row back and says why`, async () => {
    const o = await open(list, 'short', { refuse: true });
    await slide(o.page, id);
    await o.page.click(`.sw-act[data-id="${id}"]`);
    await o.page.waitForSelector('.oops');
    assert.equal(await count(o.page, `.sw[data-sw="${id}"]`), 1);
    assert.equal(await count(o.page, '.bs'), 0);
    assert.equal(await o.page.innerText('.sw-foot'), 'Archived, 2');
  });
}

test('a finger slides a row; a finger going down the list scrolls it', async () => {
  const o = await open('threads', 'long', { touch: true });
  const p = o.page;
  const cdp = await p.context().newCDPSession(p);
  const finger = async (dx: number, dy: number): Promise<void> => {
    const b = (await p.locator('.sw[data-sw="t4"]').boundingBox())!;
    const x = b.x + 250, y = b.y + 20;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    for (let i = 1; i <= 8; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + (dx * i) / 8, y: y + (dy * i) / 8 }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };
  await finger(-140, 4);
  await p.waitForSelector('.sw.open[data-sw="t4"]');
  await finger(140, 0);
  await p.waitForFunction(() => !document.querySelector('.sw.open'));
  await finger(-6, -200);
  await p.waitForFunction(() => (document.querySelector('.at')?.scrollTop ?? 0) > 50);
  assert.equal(await count(p, '.sw.open'), 0);
  assert.equal((await o.opened()).length, 0);
});

test('Threads folds to its count; what needs you or is unread stays; it holds through a redraw', async () => {
  const o = await open('threads', 'long');
  const p = o.page;
  assert.equal(await p.innerText('.th-h'), 'Threads');
  await p.focus('[data-a="foldthreads"]');
  await p.keyboard.press('Enter');
  assert.equal(await p.innerText('.th-h'), 'Threads, 60');
  assert.equal(await p.evaluate(() => document.activeElement?.getAttribute('data-a')), 'foldthreads');
  assert.deepEqual(await p.locator('.sw').evaluateAll((r) => r.map((e) => e.getAttribute('data-sw'))), ['t0', 't2', 't33']);
  // a slide and an archive draw the list again
  await slide(p, 't2');
  await p.click('.sw-act[data-id="t2"]');
  await p.waitForSelector('[data-a="cmundo"]');
  assert.equal(await p.innerText('.th-h'), 'Threads, 59');
  await p.click('[data-a="cmundo"]');
  await p.waitForSelector('.sw[data-sw="t2"]');
  await p.click('[data-a="foldthreads"]');
  assert.equal(await count(p, '.sw'), 60);
  assert.deepEqual(o.errors, []);
});

test('300 chats: all but the archived are listed, and search finds among the archived too', async () => {
  const o = await open('chats', 'long');
  const p = o.page;
  assert.equal(await p.innerText('.sw-foot'), 'Archived, 12');
  assert.equal(await count(p, '.sw'), 300);
  await p.fill('input[data-in="find"]', 'opening hours');
  await p.waitForFunction(() => document.querySelector('.sw-foot')?.textContent === 'Archived, 1');
  assert.equal(await count(p, '.sw'), 0);
  assert.deepEqual(o.errors, []);
});

test('home: a card slides to Archive its project, which goes under "Archived" with Undo and Bring back', async () => {
  const o = await open('home', 'short');
  const p = o.page;
  const id = (await p.locator('.sw').first().getAttribute('data-sw'))!;
  const all = await count(p, '.wgrid [data-card]');
  await slide(p, id);
  assert.equal(await count(p, `.sw.open[data-sw="${id}"]`), 1);
  assert.equal((await o.opened()).length, 0, 'a slide opens nothing');
  await p.click(`.sw-act[data-id="${id}"]`);
  await p.waitForSelector('[data-a="cmundo"]');
  assert.equal(await count(p, '.wgrid [data-card]'), all - 1);
  assert.equal(await p.innerText('.sw-foot'), 'Archived, 1');
  assert.ok((await o.acts()).some((a) => a.name === 'chatmenu.archiveProject'));

  await p.click('[data-a="cmundo"]');
  await p.waitForSelector(`.sw[data-sw="${id}"]`);
  assert.equal(await count(p, '.sw-foot'), 0);

  await slide(p, id);
  await p.click(`.sw-act[data-id="${id}"]`);
  await p.click('[data-a="cmx"].ak-go');
  await p.click('.sw-foot');
  await p.click('.sw-back');
  await p.waitForSelector(`.sw[data-sw="${id}"]`);
  assert.equal(await count(p, '.wgrid [data-card]'), all);
  assert.deepEqual(o.errors, []);
});
