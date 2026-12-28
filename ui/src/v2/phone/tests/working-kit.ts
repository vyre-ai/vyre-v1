// For the phone tests: a chat whose agent takes the steps the test sends, and a finger that can press, hold and swipe.
import { openSurface } from '../../harness/browser.ts';
import type { Opened } from '../../harness/browser.ts';

export interface Mouse {
  move(x: number, y: number): Promise<void>;
  down(): Promise<void>;
  up(): Promise<void>;
}
export const mouse = (s: Opened): Mouse => (s.page as unknown as { mouse: Mouse }).mouse;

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
