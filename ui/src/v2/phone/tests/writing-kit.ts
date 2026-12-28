// What the phone tests of a reply being written share: a chat opened on a phone, and one whose agent takes the steps the test sends.
import { openSurface } from '../../harness/browser.ts';
import type { Opened } from '../../harness/browser.ts';

interface Mouse {
  move(x: number, y: number): Promise<void>;
  down(): Promise<void>;
  up(): Promise<void>;
}
export const mouse = (s: Opened): Mouse => (s.page as unknown as { mouse: Mouse }).mouse;
export const open = async (id = 'calls:v3'): Promise<Opened> => {
  const s = await openSurface('phone', { view: 'thread', id, size: { width: 390, height: 844 } });
  await s.waitFor('.cm textarea');
  return s;
};
export const stopped = async (s: Opened): Promise<number> => (await s.calls()).filter((c) => c.kind === 'act' && c.name === 'room.stop').length;
/** What a person can see of the Stop button. */
export const stopSeen = (s: Opened): Promise<boolean> => s.page.evaluate(`(() => { const b = document.querySelector('.cm [aria-label=Stop]'); return !!b && b.getBoundingClientRect().width > 0; })()`);
export const row = async (s: Opened): Promise<string> => (await s.text('.ms.live')).replace(/\s+/g, ' ').trim();

/** A chat on the phone whose agent takes the steps the test sends, one frame at a time. */
export const working = async (inChat = ['mira', 'jordan'], chat: { messages?: object[]; topic?: string } = {}, moving = false): Promise<{ s: Opened; frame: (f: object) => Promise<void> }> => {
  const s = await openSurface('phone', { view: 'home', size: { width: 390, height: 844 }, motion: moving });
  await s.page.evaluate(`(() => {
    const p = window.__v2.provider, stream = p.stream.bind(p);
    p.stream = (name, input, on) => (name === 'session.turns' ? ((window.__frame = on.frame), { send: () => {}, close: () => {} }) : stream(name, input, on));
    const get = p.get.bind(p), watch = p.watch.bind(p), seat = (name, v) => (name === 'phone.thread' ? { ...v, thread: { ...v.thread, who: ${JSON.stringify(inChat)}${chat.topic !== undefined ? `, n: ${JSON.stringify(chat.topic)}` : ''} }, messages: ${chat.messages ? JSON.stringify(chat.messages) : 'v.messages'} } : v);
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
export const READ = { id: 'a', name: 'Read', state: 'done', detail: 'plan.md' };
