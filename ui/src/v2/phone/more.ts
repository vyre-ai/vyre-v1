// "More" on a phone: the same list as a window's on a computer (../more.ts), put at the right of a phone screen's head.
import { moreHtml, newPlace } from '../more.ts';
import type { MoreWindow } from '../more.ts';
import { openOld } from '../older.ts';
import type { Older, OlderId } from '../older.ts';

/** The window a phone screen stands for, or null when it has nothing behind "More". */
export function phoneWindow(view: string, id: string, projectId = ''): MoreWindow | null {
  if (view === 'mail' || view === 'running') return { kind: view, surface: view };
  if (view !== 'thread' && view !== 'threads') return null;
  const [project = '', thread = ''] = id.split(':');
  if (project === 'c') return thread ? { kind: 'room', surface: 'room', id } : null;
  // the window can stand on a goal: the old page only knows the project behind it
  const real = projectId || (project.startsWith('gol_') ? '' : project);
  return real ? { kind: 'room', surface: 'room', projectId: real } : null;
}

/** Puts the button, and the menu it opens, into `bar`. Nothing when this person can open nothing behind it on a phone. */
export function putMore(bar: HTMLElement, w: MoreWindow, older: Older | undefined, go: (kind: string) => void): void {
  // what only a computer can open is no reason for a button here
  if (!moreHtml(w, older, 0, 0).includes('role="menuitem"')) return;
  const doc = bar.ownerDocument;
  const button = doc.createElement('button');
  button.type = 'button';
  button.className = 'x7-pmb';
  button.textContent = 'More';
  button.setAttribute('aria-expanded', 'false');
  let menu: HTMLElement | null = null;
  const close = (): void => {
    menu?.remove();
    menu = null;
    button.setAttribute('aria-expanded', 'false');
  };
  button.addEventListener('click', (e) => {
    e.stopPropagation();
    if (menu) return close();
    const holder = doc.createElement('div');
    holder.innerHTML = moreHtml(w, older, 0, 0); // standard-ok: moreHtml escapes every value
    menu = holder.firstElementChild as HTMLElement;
    menu.classList.add('x7-pm');
    menu.removeAttribute('style');
    menu.addEventListener('click', (press) => {
      press.stopPropagation();
      const k = (press.target as Element).closest<HTMLElement>('[data-k]')?.dataset['k'];
      if (!k) return;
      close();
      const to = newPlace(k);
      if (to) go(to);
      else openOld(older, k as OlderId);
    });
    bar.append(menu);
    button.setAttribute('aria-expanded', 'true');
    menu.querySelector<HTMLElement>('[role^=menuitem]')?.focus();
  });
  bar.append(button);
}
