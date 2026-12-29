// The laws that touch the Automations surface (L55, L59), what waits, keyboard, escaping, two mounts and the one composer, in a real browser on its sample set.
import test from 'node:test';
import assert from 'node:assert/strict';
import { actions, boot, special, status, text } from './tests/run-kit.ts';
import type { W } from './tests/run-kit.ts';

test('waiting block: each thing that waits says why and offers the one word that moves it', async () => {
  const p = await boot('board', undefined, ['resting']);
  assert.match(await status(p), /^21 running, 3 waiting\.$/);
  const t = await text(p, '.rn-rest');
  assert.match(t, /Send version 3: waiting for this Mac, 59 of 120 to go\./);
  assert.match(t, /Invoice run: scheduled for Friday 19 December, 09:00\./);
  assert.match(t, /Follow-up: budget reached, \$600 of \$600\./);
  await p.locator('[data-a=rest][data-v=raise]').click();
  assert.match(await text(p, '.rn-okl.top'), /budget raised to \$800/);
  assert.match(await status(p), /2 waiting/);
  assert.deepEqual((await actions(p)).map((x) => x['type']), ['raise']);
  await p.close();
});

test('L59: money shows once, as one total above zero, and opens by tool; no cost or time on a step', async () => {
  const p = await boot('loop', 'fu');
  assert.equal(await text(p, '.rn-sp'), '$38 this month');
  assert.equal(await p.locator('.rn-spr').count(), 0);
  await p.locator('.rn-sp').click();
  assert.match(await text(p, '.rn-spr'), /Instantly\s+\$38/);
  assert.equal(await p.locator('.rn-sc, .rn-sd').count(), 0);
  assert.doesNotMatch(await text(p, '.rn-lsteps'), /\bFree\b|cents|\d s\b/);
  await p.close();
  const q = await boot('loop', 'sp');
  assert.equal(await q.locator('.rn-sp, .rn-sph').count(), 0);
  assert.doesNotMatch(await text(q, '.rn-lh'), /\$/);
  await q.close();
});

test('L55: the words on screen are the common ones', async () => {
  const p = await boot('board');
  const all = (await p.locator('.v2-run').innerText()) + (await p.locator('[aria-label]').evaluateAll((n) => n.map((x) => x.getAttribute('aria-label')).join(' ')));
  assert.doesNotMatch(all, /\bloops?\b|\bresting\b|\bcapped\b|no model/i);
  assert.equal(await p.locator('button[aria-label="New automation"][title="New automation"]').count(), 1);
  const l = await boot('loop', 'fu');
  assert.deepEqual(await l.locator('.rn-tab').allInnerTexts(), ['Steps', 'Runs']);
  await p.close();
  await l.close();
});

test('text from data is text: a name with markup does not become markup', async () => {
  const p = await special((X, el) => {
    const data = X.createSampleProvider(X.sample);
    const get = data.get.bind(data);
    type Board = { loops: Array<{ n: string; tl: string; last: string; when: string }> };
    const evil = (b: Board): Board => {
      const e = '<img src=x onerror="window.pwned=1">';
      Object.assign(b.loops[0]!, { n: e, tl: e, last: e, when: e });
      return b;
    };
    (data as { get: unknown }).get = async (q: string, i?: unknown) => evil((await get(q, i)) as Board);
    const watch = data.watch.bind(data);
    (data as { watch: unknown }).watch = (q: string, i: unknown, on: (v: unknown) => void) => watch(q, i, (v: unknown) => on(evil(v as Board)));
    X.mount(el, { view: 'board', theme: 'light', start: ['open=dr'], data, onAction() {}, onOpen() {} });
  });
  await p.waitForSelector('.rn-row');
  assert.equal(await p.locator('#host img').count(), 0);
  assert.equal(await p.evaluate(() => (window as unknown as { pwned?: number }).pwned), undefined);
  assert.match(await text(p, '.rn-row[data-id=dr] .rn-nm'), /<img src=x onerror=/);
  await p.close();
});

test('two mounts of the same surface do not share state, and unmount lets go', async () => {
  const p = await special((X, el) => {
    const second = document.createElement('div');
    second.id = 'second';
    document.body.appendChild(second);
    const mk = (e: HTMLElement, theme: string): { unmount(): void } => X.mount(e, { view: 'board', theme, data: X.createSampleProvider(X.sample), onAction() {}, onOpen() {} });
    mk(el, 'light');
    (window as unknown as { two: { unmount(): void } }).two = mk(second, 'dark');
  });
  await p.waitForSelector('#second .rn-row');
  await p.locator('#host .rn-row[data-id=dr] .rn-main').click();
  await p.locator('#host .rn-row[data-id=dr] button[aria-label=Pause]').click();
  assert.equal(await p.locator('#second .rn-row.open').count(), 0);
  assert.match(await text(p, '#second [data-status]'), /^21 running/);
  assert.equal(await p.locator('#second[data-theme=dark]').count(), 1);
  await p.evaluate(() => (window as unknown as { two: { unmount(): void } }).two.unmount());
  assert.equal(await p.locator('#second *').count(), 0);
  await p.close();
});

test('the one composer: say() changes the open automation and the board, hint() names it', async () => {
  const p = await boot('loop', 'fu');
  const say = (t: string): Promise<boolean> => p.evaluate((x) => (window as unknown as W).__v2.surface.say!(x), t);
  assert.equal(await p.evaluate(() => (window as unknown as W).__v2.surface.hint!()), 'Ask or change Follow-up');
  assert.equal(await say('remove step 2'), true);
  assert.equal(await p.locator('.rn-lstep').count(), 4);
  assert.equal(await say('Wait 2 days, then if no reply, send the second email'), true);
  assert.equal(await p.locator('.rn-lstep').count(), 6);
  assert.equal(await say('pause'), true);
  assert.match(await text(p, '.rn-lh'), /Paused\. Resume\./);
  assert.equal(await say('what is the weather'), false);
  await p.close();
  const b = await boot('board');
  assert.equal(await b.evaluate(() => (window as unknown as W).__v2.surface.hint!()), 'Ask or change Automations');
  assert.equal(await b.evaluate(() => (window as unknown as W).__v2.surface.say!('Check our prices every morning')), true);
  assert.equal(await b.locator('.rn-add').count(), 1);
  await b.close();
});

test('keyboard: a step moves with the arrows on its grip, and the grip has a name', async () => {
  const p = await boot('loop', 'fu');
  const grip = p.locator('.rn-lstep[data-i="0"] .rn-grip');
  assert.match((await grip.getAttribute('aria-label')) ?? '', /^Move step 1\./);
  await grip.focus();
  await p.keyboard.press('ArrowDown');
  assert.match(await text(p, '.rn-lstep[data-i="1"] .rn-lt'), /^Wait 2 days/);
  assert.equal(await p.evaluate(() => (document.activeElement as HTMLElement).dataset['i']), '1');
  await p.close();
});

test('keyboard: tabbing through the board, a row is one stop; the face and the name are not stops of their own', async () => {
  const p = await boot('board');
  assert.equal(await p.locator('.rn-main [role=link], .rn-main [tabindex], .rn-row [data-a=agent]').count(), 0);
  const stops: string[] = [];
  for (let i = 0; i < 600; i++) {
    await p.keyboard.press('Tab');
    const s = await p.evaluate(() => {
      const a = document.activeElement as HTMLElement | null;
      if (!a || a === document.body) return 'body';
      const row = a.closest('.rn-row');
      return row ? `row:${row.getAttribute('data-id')}:${a.className}` : `other:${a.className || a.tagName}`;
    });
    if (s === "body" && stops.length > 5) break;
    stops.push(s);
  }
  const rows = stops.filter((s) => s.startsWith('row:'));
  const ids = rows.map((s) => s.split(':')[1]);
  assert.equal(new Set(ids).size, 21, 'every automation row is reached');
  assert.equal(ids.length, 21, 'once each');
  assert.ok(rows.every((s) => s.endsWith(':rn-main')), 'the one stop of a row is its main button');
  assert.ok(stops.some((s) => s.startsWith('other:rn-who')), 'an agent in the Agents list is a button you can reach');
  await p.keyboard.press('Shift+Tab');
  await p.keyboard.press('Enter');
  await p.close();
});

test('dark and light both draw; the host takes the theme', async () => {
  for (const theme of ['light', 'dark'] as const) {
    const p = await boot('board', undefined, [], theme);
    assert.equal(await p.locator(`.v2.v2-run[data-theme=${theme}]`).count(), 1);
    await p.close();
  }
});
