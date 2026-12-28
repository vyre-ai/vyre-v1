// The work sheet on the phone: it opens over the chat from the bottom, closes once, keeps the focus, and never takes the reader away from the place. In a real browser.
// @reads /ui/src/v2/phone/index.ts
// @reads /ui/src/v2/phone/writing.ts
// @reads /ui/src/v2/phone/work-sheet.ts
// @reads /ui/src/v2/morph.ts
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { closeBrowser } from '../harness/browser.ts';
import { READ, mouse, working } from './tests/working-kit.ts';

after(closeBrowser);

test('the work opens as a sheet from the bottom, with a scrim, and stays over the chat', async () => {
  const { s, frame } = await working();
  await frame({ type: 'start', agentId: 'mira' });
  await frame({ type: 'step', steps: [READ, { ...READ, id: 'b', state: 'live', name: 'Write', detail: 'report.md' }] });
  await s.waitFor('.wk-line');
  await s.click('.wk-open');
  await s.waitFor('.wk-panel .wk-sheet');
  assert.equal(await s.count('.wk-panel .wk-scrim'), 1);
  assert.equal(await s.count('.wk-panel .wk-sheet .wk-grip'), 1);
  const g = await s.page.evaluate<{ top: number; bottom: number; height: number }>(`(() => { const r = document.querySelector('.wk-sheet').getBoundingClientRect(); return { top: r.top, bottom: r.bottom, height: r.height }; })()`);
  assert.ok(Math.abs(g.bottom - 844) <= 1, 'the sheet sits at the bottom of the screen');
  assert.ok(g.top > 0 && g.height < 844, 'the chat stays visible above it');
  assert.equal(await s.page.evaluate(`document.querySelector('.wk-sheet').getAttribute('role')`), 'dialog');
  assert.equal(await s.page.evaluate(`document.querySelector('.wk-sheet').getAttribute('aria-modal')`), 'true');
  const tap = { x: 195, y: Math.max(1, Math.round(g.top * 0.7)) };
  await mouse(s).move(tap.x, tap.y);
  await mouse(s).down();
  await mouse(s).up();
  assert.equal(await s.count('.wk-panel'), 0, 'a press on the dimmed chat closes it');
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test('a swipe down closes the work sheet, and a short drag springs back', async () => {
  const { s, frame } = await working();
  await frame({ type: 'start', agentId: 'mira' });
  await frame({ type: 'step', steps: [READ, { ...READ, id: 'b', state: 'live', name: 'Write', detail: 'report.md' }] });
  await s.waitFor('.wk-line');
  const grip = (): Promise<{ x: number; y: number }> => s.page.evaluate<{ x: number; y: number }>(`(() => { const r = document.querySelector('.wk-grip').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  await s.click('.wk-open');
  await s.waitFor('.wk-panel .wk-sheet');
  let p = await grip();
  await mouse(s).move(p.x, p.y);
  await mouse(s).down();
  await mouse(s).move(p.x, p.y + 24);
  assert.equal(await s.count('.wk-panel'), 1, 'a small drag leaves it open');
  await mouse(s).up();
  assert.equal(await s.count('.wk-panel'), 1);
  assert.equal(await s.page.evaluate(`document.querySelector('.wk-sheet').style.transform`), '', 'it springs back');
  p = await grip();
  await mouse(s).move(p.x, p.y);
  await mouse(s).down();
  await mouse(s).move(p.x, p.y + 150);
  await mouse(s).up();
  assert.equal(await s.count('.wk-panel'), 0, 'a swipe down closes it');
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test('the work sheet slides down as it closes, and the way out catches no press', async () => {
  const { s, frame } = await working(['mira', 'jordan'], {}, true);
  await frame({ type: 'start', agentId: 'mira' });
  await frame({ type: 'step', steps: [READ, { ...READ, id: 'b', state: 'live', name: 'Write', detail: 'report.md' }] });
  await s.waitFor('.wk-line');
  const moving = (): Promise<boolean> => s.page.evaluate(`(() => { const el = document.querySelector('.wk-panel .wk-sheet'); return !!el && el.getAnimations().length > 0; })()`);
  const gone = (): Promise<void> => s.page.waitForFunction(() => !document.querySelector('.wk-leaving'), undefined, { timeout: 2500 });
  await s.click('.wk-open');
  await s.waitFor('.wk-panel .wk-sheet');
  assert.equal(await moving(), true, 'the sheet rises in');
  const g = await s.page.evaluate<{ top: number }>(`(() => ({ top: document.querySelector('.wk-sheet').getBoundingClientRect().top }))()`);
  await mouse(s).move(195, Math.max(1, Math.round(g.top * 0.7)));
  await mouse(s).down();
  await mouse(s).up();
  assert.equal(await s.count('.wk-panel:not(.wk-leaving)'), 0, 'the sheet is closed at once');
  assert.equal(await s.count('.wk-leaving'), 1, 'a fading sheet stays on its way out');
  assert.equal(await s.page.evaluate(`document.querySelector('.wk-leaving').getAttribute('aria-hidden')`), 'true');
  assert.equal(await s.page.evaluate(`document.querySelector('.wk-leaving').hasAttribute('inert')`), true);
  assert.equal(await s.page.evaluate(`getComputedStyle(document.querySelector('.wk-leaving .wk-sheet')).pointerEvents`), 'none', 'the way out catches no press');
  assert.equal(await s.page.evaluate(`document.querySelector('.wk-leaving .wk-sheet').getAnimations().length > 0`), true, 'it slides down');
  await gone();
  await s.click('.wk-open');
  await s.waitFor('.wk-panel .wk-sheet');
  await s.page.waitForFunction(() => { const el = document.querySelector('.wk-panel:not(.wk-leaving) .wk-sheet'); return !!el && el.getAnimations().every((a) => a.playState === 'finished'); }, undefined, { timeout: 2000 });
  const grip = (): Promise<{ x: number; y: number }> => s.page.evaluate<{ x: number; y: number }>(`(() => { const r = document.querySelector('.wk-grip').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  const p = await grip();
  await mouse(s).move(p.x, p.y);
  await mouse(s).down();
  await mouse(s).move(p.x, p.y + 150);
  await mouse(s).up();
  assert.equal(await s.count('.wk-panel:not(.wk-leaving)'), 0);
  assert.equal(await s.count('.wk-leaving'), 1, 'a swiped sheet slides away from where the finger left it');
  await gone();
  await s.click('.wk-open');
  await s.waitFor('.wk-panel .wk-sheet');
  await s.click('.at-top [data-a="back"]');
  assert.equal(await s.count('.wk-panel:not(.wk-leaving)'), 0);
  assert.equal(await s.count('.wk-leaving'), 1, 'Back lets the sheet slide away too');
  await gone();
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test('a closed work sheet leaves once while words keep coming, and opened again at once it stays and can be pressed', async () => {
  const { s, frame } = await working(['mira', 'jordan'], {}, true);
  const steps = (n: number): object => ({ type: 'step', steps: Array.from({ length: n }, (_, i) => ({ ...READ, id: 's' + i, state: 'live' })) });
  await frame({ type: 'start', agentId: 'mira' });
  await frame(steps(1));
  await s.waitFor('.wk-line');
  await s.click('.wk-open');
  await s.waitFor('.wk-panel .wk-sheet');
  // closed, and more of the work arrives, all in one go: no time passes in which the sheet could have left by itself
  const same = await s.page.evaluate<boolean>(`(() => {
    document.querySelector('.wk-panel [data-act="work-close"]').click();
    const first = document.querySelector('.wk-leaving');
    window.__frame(${JSON.stringify({ turnId: 't', ...steps(2) })});
    window.__v2.clock.advance(100);
    const now = document.querySelectorAll('.wk-leaving');
    return !!first && now.length === 1 && now[0] === first;
  })()`);
  assert.equal(same, true, 'the sheet on its way out is not started again');
  await s.page.waitForFunction(() => !document.querySelector('.wk-leaving'), undefined, { timeout: 2500 });
  await s.click('.wk-open');
  await s.waitFor('.wk-panel .wk-sheet');
  const again = await s.page.evaluate<{ panels: number; inert: boolean }>(`(() => {
    document.querySelector('.wk-panel [data-act="work-close"]').click();
    document.querySelector('.wk-open').click();
    const open = document.querySelectorAll('.wk-panel:not(.wk-leaving)');
    return { panels: open.length, inert: !!open[0]?.hasAttribute('inert') };
  })()`);
  assert.deepEqual(again, { panels: 1, inert: false }, 'the sheet opened again is a real one');
  await s.page.waitForFunction(() => !document.querySelector('.wk-leaving'), undefined, { timeout: 2500 });
  assert.equal(await s.count('.wk-panel'), 1, 'it does not go away with the old one');
  await s.click('.wk-sheet [data-act="work-close"]');
  assert.equal(await s.count('.wk-panel:not(.wk-leaving)'), 0);
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test('Back and Escape close the work sheet without leaving the chat', async () => {
  const { s, frame } = await working();
  await frame({ type: 'start', agentId: 'mira' });
  await frame({ type: 'step', steps: [READ, { ...READ, id: 'b', state: 'live', name: 'Write', detail: 'report.md' }] });
  await s.waitFor('.wk-line');
  const count = async (): Promise<number> => (await s.events()).length;
  const before = await count();
  await s.click('.wk-open');
  await s.waitFor('.wk-panel .wk-sheet');
  await s.click('.at-top [data-a="back"]');
  assert.equal(await s.count('.wk-panel'), 0, 'Back closes the sheet first');
  assert.equal(await count(), before, 'and does not leave the chat');
  await s.click('.wk-open');
  await s.waitFor('.wk-panel .wk-sheet');
  await s.press('.wk-panel [data-act="work-close"]', 'Escape');
  assert.equal(await s.count('.wk-panel'), 0, 'Escape closes it');
  assert.equal(await count(), before);
  await s.click('.at-top [data-a="back"]');
  assert.equal((await s.events()).some((e) => e.open?.kind === 'back'), true, 'Back leaves the chat once the sheet is closed');
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test('reading does not scroll away when the work sheet opens or new steps arrive', async () => {
  const many = Array.from({ length: 36 }, (_, i) => ({ k: 'm', by: i % 2 ? 'mira' : 'jordan', at: '', t: 'Line ' + (i + 1) + '. ' + 'Words that take room in the chat. '.repeat(3) }));
  const { s, frame } = await working(['mira', 'jordan'], { messages: many });
  const steps = Array.from({ length: 30 }, (_, i) => ({ id: 's' + i, name: 'Read', state: i === 29 ? 'live' : 'done', detail: 'file-' + i + '.md' }));
  await frame({ type: 'start', agentId: 'mira' });
  await frame({ type: 'step', steps });
  await s.waitFor('.wk-line');
  const top = await s.page.evaluate<number>(`(() => { const c = document.querySelector('.at.thr'); c.scrollTop = 140; return c.scrollTop; })()`);
  assert.ok(top > 0, 'the chat is tall enough to read back');
  await s.click('.wk-open');
  await s.waitFor('.wk-panel .wk-sheet');
  assert.equal(await s.page.evaluate<number>(`document.querySelector('.at.thr').scrollTop`), top, 'opening the sheet leaves the chat where it was');
  const rows = await s.page.evaluate<number>(`(() => { const b = document.querySelector('.wk-body'); b.scrollTop = 60; return b.scrollTop; })()`);
  assert.ok(rows > 0, 'the rows scroll inside the sheet');
  await frame({ type: 'step', steps: [...steps, { id: 's-last', name: 'Write', state: 'live', detail: 'report.md' }] });
  assert.equal(await s.page.evaluate<number>(`document.querySelector('.at.thr').scrollTop`), top, 'new steps do not pull the chat away');
  assert.equal(await s.page.evaluate<number>(`document.querySelector('.wk-body').scrollTop`), rows, 'nor the rows away');
  await s.press('.wk-panel [data-act="work-close"]', 'Escape');
  assert.equal(await s.page.evaluate<number>(`document.querySelector('.at.thr').scrollTop`), top, 'closing it leaves the chat where it was');
  assert.deepEqual(s.errors(), []);
  await s.close();
});


test('the work sheet stays shut when the same agent starts working again', async () => {
  const { s, frame } = await working();
  await frame({ type: 'start', agentId: 'mira' });
  await frame({ type: 'step', steps: [READ, { ...READ, id: 'b', state: 'live', name: 'Write', detail: 'report.md' }] });
  await s.waitFor('.wk-line');
  await s.click('.wk-open');
  await s.waitFor('.wk-panel .wk-sheet');
  await frame({ type: 'end' });
  await s.page.waitForFunction(() => !document.querySelector('.wk-panel'));
  await s.page.waitForFunction(() => !document.querySelector('.wk-line'));
  await frame({ type: 'start', agentId: 'mira' });
  await frame({ type: 'step', steps: [READ] });
  await s.waitFor('.wk-line');
  await s.advance(300);
  assert.equal(await s.count('.wk-panel'), 0, 'the sheet does not come back on its own');
  await s.click('.wk-open');
  await s.waitFor('.wk-panel .wk-sheet');
  assert.equal(await s.count('.wk-panel .wk-sheet'), 1, 'one tap opens it again');
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test('the open work sheet takes focus, Tab stays inside it, and focus comes back when it closes', async () => {
  const { s, frame } = await working();
  await frame({ type: 'start', agentId: 'mira' });
  await frame({ type: 'step', steps: [READ, { ...READ, id: 'b', state: 'live', name: 'Write', detail: 'report.md' }] });
  await s.waitFor('.wk-line');
  await s.click('.wk-open');
  await s.waitFor('.wk-panel .wk-sheet');
  assert.equal(await s.page.evaluate(`document.querySelector('.wk-sheet').contains(document.activeElement)`), true, 'focus moves into the sheet');
  const keys = (s.page as unknown as { keyboard: { press(k: string): Promise<void> } }).keyboard;
  for (let i = 0; i < 6; i++) {
    await keys.press(i % 2 ? 'Shift+Tab' : 'Tab');
    assert.equal(await s.page.evaluate(`!!document.activeElement?.closest('.wk-sheet')`), true, 'Tab stays inside the sheet');
  }
  await s.press('.wk-panel [data-act="work-close"]', 'Escape');
  assert.equal(await s.count('.wk-panel'), 0);
  assert.equal(await s.page.evaluate(`document.activeElement?.classList.contains('wk-open')`), true, 'focus comes back to the work line');
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test('closing the sheet for a second working agent returns focus to that agent work line', async () => {
  const { s, frame } = await working(['mira', 'sage', 'jordan']);
  await frame({ type: 'start', agentId: 'mira', turnId: 't1' });
  await frame({ type: 'step', turnId: 't1', steps: [READ] });
  await frame({ type: 'start', agentId: 'sage', turnId: 't2' });
  await frame({ type: 'step', turnId: 't2', steps: [{ id: 'z', name: 'Read', state: 'live', detail: 'notes.md' }] });
  await s.waitFor('.wk-open[data-id="sage"]');
  assert.equal(await s.count('.wk-open'), 2, 'two agents are working in the chat');
  await s.click('.wk-open[data-id="sage"]');
  await s.waitFor('.wk-panel .wk-sheet');
  assert.match(await s.text('.wk-sheet'), /Sage/, 'the sheet is for the agent whose line was tapped');
  await s.press('.wk-panel [data-act="work-close"]', 'Escape');
  assert.equal(await s.count('.wk-panel'), 0);
  assert.equal(await s.page.evaluate(`document.activeElement?.dataset?.id`), 'sage', 'focus comes back to the work line of the agent whose sheet was closed');
  assert.deepEqual(s.errors(), []);
  await s.close();
});
