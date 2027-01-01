// The way out of a reply that waits or failed, on a phone: each button does what it does on a computer (room.ts "way").
import type { Host } from './click.ts';
import { keepNames } from './threads.ts';
import type { Thread } from './types.ts';

const retry = (b: HTMLElement, turn: string): void => {
  b.dataset['a'] = 'retry';
  b.dataset['turn'] = turn;
};

/** Returns true when the press is now a Try again, for the click handler to run it. */
export function pressWay(h: Host, b: HTMLElement): boolean {
  const key = b.dataset['key'] ?? '';
  const at = key.indexOf(':');
  const kind = at < 0 ? key : key.slice(0, at);
  const rest = key.slice(at + 1);
  const turn = b.dataset['turn'] ?? '';
  const ctx = h.ctx();
  const thread = (ctx.id ?? '').split(':')[1] ?? '';
  const say = (e: unknown): void => {
    b.removeAttribute('disabled');
    h.u.note = (e as { sentence?: string }).sentence ?? (e instanceof Error ? e.message : String(e));
    h.render();
  };
  // once pressed it rests until the server answered; a refusal brings it back with its reason
  const run = (work: Promise<unknown>): void => {
    b.setAttribute('disabled', '');
    void work.then(() => ctx.data.get('phone.thread', { id: ctx.id ?? '' })).then((t) => {
      if (h.ctx().id === ctx.id) h.D.thread = keepNames(t as Thread, h.D.thread);
      h.render();
    }, say);
  };
  if (kind === 'continue_turn') return retry(b, rest), true;
  if (kind === 'unlock_vault' || kind === 'open_vault') ctx.onOpen({ kind: 'vault' });
  else if (kind === 'set_space_key' || kind === 'pick_model') ctx.onOpen({ kind: 'settings', id: 'ai' });
  else if (kind === 'undo_trash') run((async () => { for (const file of rest.split(',').filter(Boolean)) await ctx.data.act('phone.untrash', { file }); })());
  else if (kind === 'allow_changes') run(ctx.data.act('phone.allow_changes', { change: rest }));
  else if (kind === 'install') return retry(b, turn), true;
  else if (kind === 'turn_on_wsl') {
    const steps = b.dataset['steps'] ?? '';
    void ctx.copy?.(steps);
    h.u.note = (ctx.copy ? 'Copied the steps. ' : '') + steps;
    h.render();
  } else {
    // the chat moves first, then the same reply runs there
    const moved = ctx.data.act(kind === 'run_on_my_computer' ? 'phone.run_here' : 'phone.run_on_server', { thread });
    run(turn ? moved.then(() => ctx.data.act('phone.retry', { turn })) : moved);
  }
  return false;
}
