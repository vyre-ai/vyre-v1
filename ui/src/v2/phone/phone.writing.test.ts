// A reply being written in a chat on the phone: the words and the name while they arrive, and a Stop button that works, in a real browser.
// Playwright click() is too short to see a button that is redrawn under the finger: the press here is held while the chat redraws.
// @reads /ui/src/v2/phone/index.ts
// @reads /ui/src/v2/phone/writing.ts
// @reads /ui/src/v2/morph.ts
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { closeBrowser, openSurface } from '../harness/browser.ts';
import type { Opened } from '../harness/browser.ts';
import { createLiveProvider } from '../provider/live.ts';
import { createTestClock } from '../clock.ts';
import { maps } from './live.ts';

after(closeBrowser);

interface Mouse {
  move(x: number, y: number): Promise<void>;
  down(): Promise<void>;
  up(): Promise<void>;
}
const mouse = (s: Opened): Mouse => (s.page as unknown as { mouse: Mouse }).mouse;
const open = async (id = 'calls:v3'): Promise<Opened> => {
  const s = await openSurface('phone', { view: 'thread', id, size: { width: 390, height: 844 } });
  await s.waitFor('.cm input');
  return s;
};
const stopped = async (s: Opened): Promise<number> => (await s.calls()).filter((c) => c.kind === 'act' && c.name === 'room.stop').length;
/** What a person can see of the Stop button. */
const stopSeen = (s: Opened): Promise<boolean> => s.page.evaluate(`(() => { const b = document.querySelector('.cm [aria-label=Stop]'); return !!b && b.getBoundingClientRect().width > 0; })()`);
const row = async (s: Opened): Promise<string> => (await s.text('.ms.live')).replace(/\s+/g, ' ').trim();

test('the words show while they are written, under the name, and stay until the reply is over and saved', async () => {
  const s = await open();
  assert.equal(await s.count('.ms.live'), 0);
  assert.equal(await stopSeen(s), false);
  await s.advance(150);
  await s.waitFor('.ms.live');
  assert.match(await row(s), /Mira is writing/);
  assert.equal(await stopSeen(s), true);
  await s.advance(400);
  await s.waitFor('.ms.live .livet');
  assert.match(await row(s), /^Mira Version 3 is/);
  await s.advance(3000);
  // the reply is over and its saved message is not in the chat yet: the words do not vanish
  assert.match(await row(s), /first send of something new/);
  await s.advance(11_000);
  await s.page.waitForFunction(() => !document.querySelector('.ms.live'));
  assert.equal(await stopSeen(s), false);
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test('the saved message takes the place of the words, which are never there twice', async () => {
  const s = await open();
  const said = async (): Promise<number> => ((await s.text('.thr .chat')).match(/first send of something new/g) ?? []).length;
  const before = await said();
  await s.page.evaluate(`(() => {
    const p = window.__v2.provider, get = p.get.bind(p);
    const saved = { k: 'm', id: 'msg_sample', by: 'mira', at: '', t: 'Version 3 is ready. A first send of something new needs your OK.' };
    p.get = async (name, input) => { const v = await get(name, input); return name === 'phone.thread' ? { ...v, messages: [...v.messages, saved] } : v; };
  })()`);
  await s.advance(3500);
  await s.page.waitForFunction(() => !document.querySelector('.ms.live'));
  assert.equal(await said(), before + 1);
  assert.equal(await stopSeen(s), false);
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test('Stop held while words arrive and the chat redraws still stops', async () => {
  const s = await open();
  await s.advance(350);
  await s.waitFor('.cm [aria-label=Stop]');
  const at = await s.page.evaluate<{ x: number; y: number }>(`(() => { const r = document.querySelector('.cm [aria-label=Stop]').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  await mouse(s).move(at.x, at.y);
  await mouse(s).down();
  await s.advance(200);
  // the whole chat is drawn again, as when a message arrives
  await s.page.evaluate(`window.__v2.surface.update({})`);
  await mouse(s).up();
  assert.equal(await stopped(s), 1);
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test('a Stop that is refused says why', async () => {
  const s = await open();
  await s.advance(350);
  await s.waitFor('.cm [aria-label=Stop]');
  await s.page.evaluate(`(() => {
    const p = window.__v2.provider, act = p.act.bind(p);
    p.act = (name, input) => (name === 'room.stop' ? Promise.reject({ sentence: 'That needs the owner.' }) : act(name, input));
  })()`);
  await s.click('.cm [aria-label=Stop]');
  await s.waitFor('[role=alert]');
  assert.match(await s.text('[role=alert]'), /That needs the owner/);
  await s.close();
});

test('with words in the box the button sends, and Stop comes back when the box is empty', async () => {
  const s = await open();
  await s.advance(350);
  await s.waitFor('.cm [aria-label=Stop]');
  await s.fill('.cm input', 'wait');
  assert.equal(await stopSeen(s), false);
  assert.equal(await s.count('.cm.has .snd'), 1);
  await s.fill('.cm input', '');
  assert.equal(await stopSeen(s), true);
  await s.close();
});

test('a reply already being written when the chat is opened shows, with Stop', async () => {
  const s = await open('calls:followup');
  await s.waitFor('.ms.live');
  assert.match(await row(s), /Mira is writing: Reading the replies/);
  assert.equal(await stopSeen(s), true);
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test('a guest reads the words and gets no Stop', async () => {
  const s = await open('calls:list');
  await s.page.evaluate(`(() => {
    const p = window.__v2.provider, get = p.get.bind(p);
    p.get = (name, input) => (name === 'session.me' ? Promise.resolve({ id: 'usr_guest', name: 'Gil', guest: true }) : get(name, input));
    window.__v2.surface.update({ id: 'calls:followup' });
  })()`);
  await s.waitFor('.ms.live');
  assert.equal(await s.count('.cm [aria-label=Stop]'), 0);
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test('on a live Space Stop and the turns being written are the computer\'s own calls', async () => {
  const asked: Array<{ cap: string; input: unknown }> = [];
  const p = createLiveProvider(
    {
      call: async (cap: string, input: unknown) => {
        asked.push({ cap, input });
        return cap === 'engine.live_turns' ? { turns: [{ agentId: 'agt_a', turnId: 't', step: 'Reading' }] } : {};
      },
    },
    maps,
    createTestClock(),
  );
  assert.deepEqual(await p.get('room.live', { thread: 'thr_1' }), [{ by: 'agt_a', text: 'Reading' }]);
  await p.act('room.stop', { thread: 'thr_1' });
  assert.deepEqual(asked, [{ cap: 'engine.live_turns', input: { threadId: 'thr_1' } }, { cap: 'engine.stop', input: { threadId: 'thr_1' } }]);
});

test('a failure with the agent at work again under it says Trying again, and offers the press when the work stops', async () => {
  const s = await open();
  await s.page.evaluate(`(() => {
    const p = window.__v2.provider, get = p.get.bind(p);
    const failed = { k: 'fail', by: 'mira', t: 'That reply did not finish.', turn: 'trn_1' };
    p.get = async (name, input) => { const v = await get(name, input); return name === 'phone.thread' ? { ...v, messages: [...v.messages, failed] } : v; };
    // the sample's watch hands over its own copy of the chat, which has no failure in it
    const watch = p.watch.bind(p);
    p.watch = (name, input, on) => (name === 'phone.thread' ? () => {} : watch(name, input, on));
  })()`);
  // away and back, so the chat is read again
  await s.page.evaluate(`window.__v2.surface.update({ view: 'threads', id: 'calls' })`);
  await s.page.waitForFunction(() => !document.querySelector('.at.thr'));
  await s.page.evaluate(`window.__v2.surface.update({ view: 'thread', id: 'calls:v3' })`);
  await s.waitFor('.thr .fl');
  await s.advance(150);
  await s.waitFor('.ms.live');
  await s.page.waitForFunction(() => document.querySelector('.thr .fl')?.textContent === 'Trying again');
  await s.advance(3500);
  await s.advance(11_000);
  await s.page.waitForFunction(() => !document.querySelector('.ms.live'));
  await s.waitFor('.thr .fl [data-a=retry]');
  assert.deepEqual(s.errors(), []);
  await s.close();
});
