// A running command moves to the background from the phone, and what was moved has its own line with Stop, in a real browser.
// @reads /ui/src/v2/phone/index.ts
// @reads /ui/src/v2/phone/writing.ts
// @reads /ui/src/v2/phone/phone.css
// @reads /ui/src/v2/room/dock.ts
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { closeBrowser, openSurface } from '../harness/browser.ts';
import type { Opened } from '../harness/browser.ts';
import { createLiveProvider } from '../provider/live.ts';
import { createTestClock } from '../clock.ts';
import { maps } from './live.ts';
import { READ, working } from './tests/writing-kit.ts';

after(closeBrowser);

const COMMAND = { id: 'c', name: 'terminal_run', state: 'live', cmd: true };
const acts = async (s: Opened, name: string): Promise<unknown[]> => (await s.calls()).filter((c) => c.kind === 'act' && c.name === name).map((c) => c.input);

test('a running command moves to the background with a press, shows on its own line there, and stops from it', async () => {
  const { s, frame } = await working();
  await frame({ type: 'start', agentId: 'mira' });
  await frame({ type: 'step', steps: [READ] });
  assert.equal(await s.count('.wk-dock .wk-move'), 0, 'reading a file can not be moved');
  await frame({ type: 'step', steps: [READ, COMMAND] });
  await s.waitFor('.wk-dock .wk-move');
  assert.equal(await s.text('.wk-dock .wk-move'), 'Move to background');
  // it shows once the command has run for a few seconds (dock.css)
  await s.page.waitForFunction(() => getComputedStyle(document.querySelector('.wk-dock .wk-move')!).visibility === 'visible');
  await s.click('.wk-dock .wk-move');
  await s.waitFor('.wk-dock .wk-left');
  assert.deepEqual(await acts(s, 'room.background'), [{ thread: 'v3', agent: 'mira' }]);
  assert.match(await s.text('.wk-dock .wk-left'), /Running in the background/);
  await s.click('.wk-dock .wk-left [data-act="bg-stop"]');
  await s.page.waitForFunction(() => !document.querySelector('.wk-dock .wk-left'));
  assert.equal((await acts(s, 'room.running.stop')).length, 1);
  assert.equal((await acts(s, 'room.stop')).length, 0, 'the agent goes on');
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test('the lines above the box fit a small phone, and the button never covers what the agent does', async () => {
  const { s, frame } = await working();
  await s.page.setViewportSize({ width: 360, height: 740 });
  await frame({ type: 'start', agentId: 'mira' });
  await frame({ type: 'step', steps: [COMMAND] });
  // there, and not to be seen yet: waitFor would wait until it shows
  await s.page.waitForFunction(() => document.querySelector('.wk-dock .wk-move'));
  const tall = (): Promise<number> => s.page.evaluate<number>(`document.querySelector('.wk-dock .wk-line').getBoundingClientRect().height`);
  assert.ok((await tall()) < 60, 'a command that just started takes no more room');
  await s.page.waitForFunction(() => getComputedStyle(document.querySelector('.wk-dock .wk-move')!).visibility === 'visible');
  const seen = await s.page.evaluate<{ over: boolean; said: number; high: number }>(`(() => { const r = (q) => document.querySelector('.wk-dock ' + q).getBoundingClientRect(); const d = r('.wk-line'); return { over: r('.wk-now').bottom > r('.wk-move').top + 1 || r('.wk-now').right > r('.wk-stop:not(.wk-move)').left + 1 || r('.wk-stop:not(.wk-move)').right > innerWidth || d.right > innerWidth, said: r('.wk-now').width, high: r('.wk-move').height }; })()`);
  assert.equal(seen.over, false);
  assert.ok(seen.said >= 60, 'what it does can still be read: ' + seen.said);
  assert.ok(seen.high >= 44, 'big enough to press');
  await s.close();
});

test('a command that ran on before the chat was opened shows with its Stop, and a guest is neither asked nor shown', async () => {
  for (const guest of [false, true]) {
    const s = await openSurface('phone', { view: 'home', size: { width: 390, height: 844 } });
    await s.page.evaluate(`(() => {
      window.__asked = 0;
      const p = window.__v2.provider, get = p.get.bind(p);
      p.get = async (name, input) => {
        if (name === 'room.running') { window.__asked++; return [{ id: 'run_9', by: 'mira', began: 0, mayStop: true }]; }
        return name === 'session.me' && ${guest} ? { id: 'usr_guest', name: 'Gil', guest: true } : get(name, input);
      };
      window.__v2.surface.update({ view: 'thread', id: 'calls:list' });
    })()`);
    await s.waitFor('.cm textarea');
    if (!guest) await s.waitFor('.wk-dock .wk-left [data-act="bg-stop"]');
    await s.advance(5000);
    assert.equal(await s.count('.wk-left'), guest ? 0 : 1);
    if (guest) assert.equal(await s.page.evaluate('window.__asked'), 0);
    assert.deepEqual(s.errors(), []);
    await s.close();
  }
});

test('a press that finds nothing to move, or is refused, says so', async () => {
  for (const [answer, words] of [[`Promise.resolve({ how: 'nothing', moved: 0 })`, /Nothing is running/], [`Promise.reject({ sentence: 'That needs the owner.' })`, /That needs the owner/]] as const) {
    const { s, frame } = await working();
    await s.page.evaluate(`(() => { const p = window.__v2.provider, act = p.act.bind(p); p.act = (name, input) => (name === 'room.background' ? ${answer} : act(name, input)); })()`);
    await frame({ type: 'start', agentId: 'mira' });
    await frame({ type: 'step', steps: [COMMAND] });
    await s.waitFor('.wk-dock .wk-move');
    await s.page.waitForFunction(() => getComputedStyle(document.querySelector('.wk-dock .wk-move')!).visibility === 'visible');
    await s.click('.wk-dock .wk-move');
    await s.waitFor('[role=alert]');
    assert.match(await s.text('[role=alert]'), words);
    assert.equal(await s.count('.wk-left'), 0);
    await s.close();
  }
});

test('on a live Space the move and its Stop are the computer\'s own calls', async () => {
  const asked: Array<{ cap: string; input: unknown }> = [];
  const p = createLiveProvider({ call: async (cap: string, input: unknown) => { asked.push({ cap, input }); return cap === 'runs.tree.find' ? { roots: [] } : { how: 'moved', moved: 1 }; } }, maps, createTestClock());
  assert.deepEqual(await p.get('room.running', { thread: 'thr_1' }), []);
  await p.act('room.background', { thread: 'thr_1', agent: 'agt_a' });
  await p.act('room.running.stop', { run: 'run_1' });
  assert.deepEqual(asked.map((a) => [a.cap, a.input]), [
    ['runs.tree.find', { threadId: 'thr_1', active: true }],
    ['engine.move_to_background', { threadId: 'thr_1', agentId: 'agt_a' }],
    ['runs.node.control', { runId: 'run_1', action: 'stop' }],
  ]);
});

test('a question over the box and the end of the chat keep clear of every line above the box', async () => {
  const { s, frame } = await working();
  await s.waitFor('.pca.pin');
  await frame({ type: 'start', agentId: 'mira' });
  await frame({ type: 'step', steps: [COMMAND] });
  await s.waitFor('.wk-dock .wk-move');
  await s.click('.wk-dock .wk-move');
  await s.waitFor('.wk-dock .wk-left');
  await s.page.evaluate('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))');
  const at = await s.page.evaluate<{ pin: number; pinTop: number; dock: number; last: number }>(`(() => { const t = document.querySelector('.at.thr'); t.scrollTop = t.scrollHeight; const r = (q) => document.querySelector(q).getBoundingClientRect(); return { pin: r('.pca.pin').bottom, pinTop: r('.pca.pin').top, dock: r('.cm-dock').top, last: r('.thr .chat > :last-child').bottom }; })()`);
  assert.ok(at.pin <= at.dock, JSON.stringify(at));
  assert.ok(at.last <= at.pinTop, JSON.stringify(at));
  await s.close();
});
