// A reply being written in a chat on the phone: the words while they arrive, what the agent is doing on the box, and a Stop that works, in a real browser.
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
  await s.waitFor('.cm textarea');
  return s;
};
const stopped = async (s: Opened): Promise<number> => (await s.calls()).filter((c) => c.kind === 'act' && c.name === 'room.stop').length;
/** What a person can see of the Stop button. */
const stopSeen = (s: Opened): Promise<boolean> => s.page.evaluate(`(() => { const b = document.querySelector('.cm [aria-label=Stop]'); return !!b && b.getBoundingClientRect().width > 0; })()`);
const row = async (s: Opened): Promise<string> => (await s.text('.ms.live')).replace(/\s+/g, ' ').trim();

test('the words show while they are written, with who is writing them, and stay until the reply is over and saved', async () => {
  const s = await open();
  assert.equal(await s.count('.ms.live'), 0);
  assert.equal(await stopSeen(s), false);
  await s.advance(150);
  await s.waitFor('.wk-line');
  assert.match(await s.text('.wk-line'), /Mira/);
  assert.equal(await stopSeen(s), true);
  await s.advance(400);
  await s.waitFor('.ms.live .livet');
  // what it is doing stands on the box, not in the chat
  assert.equal(await s.count('.cm-dock .wk-line .vf'), 1);
  assert.match(await row(s), /Version 3 is/);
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

test('with words in the box the button sends, and Stop stays beside it', async () => {
  const s = await open();
  await s.advance(350);
  await s.waitFor('.cm [aria-label=Stop]');
  await s.fill('.cm textarea', 'wait');
  assert.equal(await stopSeen(s), true);
  assert.equal(await s.count('.cm.has .snd'), 1);
  await s.fill('.cm textarea', '');
  assert.equal(await stopSeen(s), true);
  await s.close();
});

test('a reply already being written when the chat is opened shows, with Stop', async () => {
  const s = await open('calls:followup');
  await s.waitFor('.wk-line');
  assert.match(await s.text('.wk-line'), /Mira\s*Reading the replies/);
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
  await s.waitFor('.wk-line');
  assert.equal(await s.count('.cm [aria-label=Stop]'), 0);
  assert.equal(await s.count('.wk-stop'), 0);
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
  await s.waitFor('.cm-dock .wk-line');
  await s.page.waitForFunction(() => document.querySelector('.thr .fl')?.textContent === 'Trying again');
  await s.advance(3500);
  await s.advance(11_000);
  await s.page.waitForFunction(() => !document.querySelector('.wk-line'));
  await s.waitFor('.thr .fl [data-a=retry]');
  assert.deepEqual(s.errors(), []);
  await s.close();
});

/** A chat on the phone whose agent takes the steps the test sends, one frame at a time. */
const working = async (inChat = ['mira', 'jordan']): Promise<{ s: Opened; frame: (f: object) => Promise<void> }> => {
  const s = await openSurface('phone', { view: 'home', size: { width: 390, height: 844 } });
  await s.page.evaluate(`(() => {
    const p = window.__v2.provider, stream = p.stream.bind(p);
    p.stream = (name, input, on) => (name === 'session.turns' ? ((window.__frame = on.frame), { send: () => {}, close: () => {} }) : stream(name, input, on));
    const get = p.get.bind(p), watch = p.watch.bind(p), seat = (name, v) => (name === 'phone.thread' ? { ...v, thread: { ...v.thread, who: ${JSON.stringify(inChat)} } } : v);
    p.get = async (name, input) => seat(name, await get(name, input));
    p.watch = (name, input, on, ...more) => watch(name, input, (v) => on(seat(name, v)), ...more);
    window.__v2.surface.update({ view: 'thread', id: 'calls:v3' });
  })()`);
  await s.waitFor('.cm textarea');
  // the line is drawn on the page's own clock, which only the test moves
  const frame = async (f: object): Promise<void> => {
    await s.page.evaluate(`window.__frame(${JSON.stringify({ turnId: 't', ...f })})`);
    await s.advance(100);
  };
  return { s, frame };
};
const READ = { id: 'a', name: 'Read', state: 'done', detail: 'plan.md' };

test('on the phone the steps stand above the box, not in the chat, and open over it', async () => {
  const { s, frame } = await working();
  await frame({ type: 'start', agentId: 'mira' });
  await frame({ type: 'step', steps: [READ, { id: 'b', name: 'web_search', state: 'failed' }] });
  await s.waitFor('.cm-dock .wk-line');
  assert.equal(await s.count('.ms.live'), 0, 'nothing of it is in the chat');
  assert.match(await s.text('.wk-line .wk-now'), /Searching the web/);
  const tall = await s.page.evaluate<number>(`document.querySelector('.wk-open').getBoundingClientRect().height`);
  assert.ok(tall >= 44, 'big enough to press');
  await s.click('.wk-open');
  assert.equal(await s.count('.wk-panel .wk-list li'), 2);
  assert.match(await s.text('.wk-panel'), /What Mira is doing[\s\S]*Failed/);
  assert.equal(await s.page.evaluate(`(() => { const r = document.querySelector('.wk-panel').getBoundingClientRect(); return r.width >= innerWidth && r.height >= innerHeight - 1; })()`), true, 'it covers the chat');
  // a step that comes while it is open joins it
  await frame({ type: 'step', steps: [READ, { id: 'b', name: 'web_search', state: 'failed' }, { ...READ, id: 'c', state: 'live' }] });
  assert.equal(await s.count('.wk-panel .wk-list li'), 3);
  await s.click('.wk-panel [data-act="work-close"]');
  assert.equal(await s.count('.wk-panel'), 0);
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test('a long step stays inside the phone\'s screen', async () => {
  const { s, frame } = await working();
  await frame({ type: 'start', agentId: 'mira' });
  await frame({ type: 'step', steps: [{ ...READ, state: 'live', detail: 'quarterly-figures-'.repeat(14) + '.md' }] });
  await s.waitFor('.wk-line');
  assert.equal(await s.page.evaluate(`(() => { const r = document.querySelector('.wk-stop').getBoundingClientRect(); return r.right <= innerWidth && document.documentElement.scrollWidth <= innerWidth; })()`), true);
  await s.close();
});

test('the reply on the phone is named only when more than one agent is in the chat', async () => {
  for (const [inChat, names] of [[['mira', 'jordan'], 0], [['mira', 'sage', 'jordan'], 1]] as const) {
    const { s, frame } = await working([...inChat]);
    await frame({ type: 'start', agentId: 'mira' });
    await frame({ type: 'text', text: 'Here it is.' });
    await s.waitFor('.ms.live .livet');
    assert.equal(await s.count('.ms.live .ms-m b'), names, inChat.join(' '));
    await s.close();
  }
});

test('with movement turned off nothing about the work moves', async () => {
  const { s, frame } = await working();
  await s.page.emulateMedia({ reducedMotion: 'reduce' });
  await frame({ type: 'start', agentId: 'mira' });
  await frame({ type: 'step', steps: [{ ...READ, state: 'live' }] });
  await s.waitFor('.wk-line');
  await s.click('.wk-open');
  const names = await s.page.evaluate<string[]>(`Array.from(document.querySelectorAll('.wk-line, .wk-line *, .wk-panel, .wk-panel *'), (e) => getComputedStyle(e).animationName).filter((n) => n !== 'none')`);
  assert.deepEqual(names, []);
  await s.close();
});

test('a finished answer on the phone says how long it worked, and opens to what it did', async () => {
  const s = await openSurface('phone', { view: 'home', size: { width: 390, height: 844 } });
  await s.page.evaluate(`(() => {
    const p = window.__v2.provider, get = p.get.bind(p);
    const saved = { k: 'm', id: 'msg_worked', by: 'mira', at: '', t: 'Done.', work: { secs: 41, steps: [{ title: 'Reading plan.md', did: 'Done in 4s.' }] } };
    p.get = async (name, input) => { const v = await get(name, input); return name === 'phone.thread' ? { ...v, messages: [...v.messages, saved] } : v; };
    const watch = p.watch.bind(p);
    // the sample's watch hands over its own copy of the chat, without this answer
    p.watch = (name, input, on) => (name === 'phone.thread' ? () => {} : watch(name, input, on));
  })()`);
  await s.page.evaluate(`window.__v2.surface.update({ view: 'thread', id: 'calls:v3' })`);
  await s.waitFor('.ms .work .workl');
  assert.equal(await s.text('.ms .work .workl'), 'Worked 41 sec');
  assert.equal(await s.count('.ms .work .steps'), 0);
  await s.click('.ms .work .workl');
  assert.match(await s.text('.ms .work .steps'), /Reading plan\.md/);
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test('two agents at work each have their own line and their own Stop', async () => {
  const { s, frame } = await working();
  await frame({ type: 'start', agentId: 'mira' });
  await frame({ type: 'start', agentId: 'otto', turnId: 'tu_two' });
  await s.page.waitForFunction(() => document.querySelectorAll('.wk-line').length === 2);
  await s.click('.wk-stop[data-agent="otto"]');
  const asked = (await s.calls()).filter((c) => c.kind === 'act' && c.name === 'room.stop');
  assert.deepEqual(asked.map((c) => (c.input as { agent?: string }).agent), ['otto']);
  await frame({ type: 'end', agentId: 'otto', turnId: 'tu_two', messageId: null });
  await s.page.waitForFunction(() => document.querySelectorAll('.wk-line').length === 1);
  await s.close();
});
