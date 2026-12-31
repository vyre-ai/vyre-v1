// A reminder that goes off is said on whatever phone page is open: its words, Show and close, under the top of the screen.
import { esc } from '../esc.ts';
import { doneSince, noReminders, openOf, reminderLine } from '../reminder-list.ts';
import type { Reminder } from '../reminder-list.ts';
import type { SurfaceCtx } from '../surface.ts';
import { I } from './icons.ts';
import type { Asks } from './types.ts';

export function phoneReminders(el: HTMLElement, ctx: () => SurfaceCtx): { start(): void; draw(): void; stop(): void } {
  const r = noReminders();
  const offs: Array<() => void> = [];

  const draw = (): void => {
    const [first] = openOf(r);
    const words = reminderLine(r);
    const was = el.querySelector<HTMLElement>('.remind');
    if (was && was.dataset['words'] === words && was.dataset['id'] === first?.id) return;
    was?.remove();
    const screen = el.querySelector('.sc');
    if (!first || !screen) return;
    const line = el.ownerDocument.createElement('div');
    line.className = 'remind';
    line.setAttribute('role', 'status');
    line.dataset['id'] = first.id;
    line.dataset['words'] = words;
    line.innerHTML = `<span>${esc(words)}</span><button class="remind-go" data-remind="show">Show</button><button class="ic-only" data-remind="close" aria-label="Close" title="Close">${I.x}</button>`; // standard-ok: the words go through esc() and the icon is a fixed drawing
    screen.append(line);
  };

  const close = (id: string): void => {
    r.gone.add(id);
    // if the server does not hear of it, the reminder comes back: it was not closed
    void ctx().data.act('phone.reminder.seen', { id }).catch(() => {
      r.gone.delete(id);
      draw();
    });
    draw();
  };

  const press = (e: Event): void => {
    const b = (e.target as Element).closest<HTMLElement>('[data-remind]');
    const id = b?.closest<HTMLElement>('.remind')?.dataset['id'];
    if (!b || !id) return;
    close(id);
    if (b.dataset['remind'] === 'show') ctx().onOpen({ kind: 'asks' });
  };

  return {
    draw,
    start(): void {
      el.addEventListener('click', press);
      offs.push(
        ctx().data.watch('phone.reminders', undefined, (v) => {
          if (v == null) return;
          r.list = (v as { items: Reminder[] }).items;
          draw();
        }),
        ctx().data.watch('phone.asks', {}, (v) => {
          if (v == null) return;
          for (const id of doneSince(r, new Set((v as Asks).asks.map((a) => a.id)))) close(id);
          draw();
        }),
      );
    },
    stop(): void {
      el.removeEventListener('click', press);
      for (const off of offs.splice(0)) off();
    },
  };
}
