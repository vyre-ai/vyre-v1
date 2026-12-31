// "More" on a phone: the same list as a window's on a computer (../more.ts), put at the right of a phone screen's head.
import { moreHtml, newPlace } from '../more.ts';
import type { MoreWindow } from '../more.ts';
import { openOld } from '../older.ts';
import type { Older, OlderId } from '../older.ts';

/** The window a phone screen stands for, or null when it has nothing behind "More". A chat has its own menu, so only Mail and Running do. */
export function phoneWindow(view: string): MoreWindow | null {
  return view === 'mail' || view === 'running' ? { kind: view, surface: view } : null;
}

/** Puts the button, and the menu it opens, into `bar`. Nothing when this person can open nothing behind it on a phone. */
export function putMore(bar: HTMLElement, w: MoreWindow, older: Older | undefined, go: (kind: string) => void, here: (line: string) => void = () => {}): void {
  const doc = bar.ownerDocument;
  // the name box of a new project is on the computer's Home; the phone has its own New project under your picture
  const list = (): string => moreHtml(w, older, 0, 0).replace(/<button data-act="more-job" data-k="go:add-project"[^<]*<\/button>/, '');
  // what only a computer can open is no reason for a button here
  if (!list().includes('role="menuitem"')) return;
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
    holder.innerHTML = list(); // standard-ok: moreHtml escapes every value
    const items = holder.firstElementChild as HTMLElement;
    items.removeAttribute('style');
    items.removeAttribute('class');
    items.style.display = 'contents';
    // the outer box is what Back closes (../layers.ts), by pressing More again; the menu inside keeps its own role
    menu = doc.createElement('div');
    menu.className = 'x7-pm';
    menu.setAttribute('role', 'dialog');
    menu.setAttribute('aria-label', 'More');
    menu.dataset['closes'] = '.x7-pmb[aria-expanded="true"]';
    menu.append(items);
    menu.addEventListener('click', (press) => {
      press.stopPropagation();
      const k = (press.target as Element).closest<HTMLElement>('[data-k]')?.dataset['k'];
      if (!k) return;
      close();
      const to = newPlace(k);
      if (to) go(to);
      else if (k.startsWith('here:')) here(k.slice(5));
      else openOld(older, k as OlderId);
    });
    bar.append(menu);
    button.setAttribute('aria-expanded', 'true');
    menu.querySelector<HTMLElement>('[role^=menuitem]')?.focus();
  });
  bar.append(button);
}
