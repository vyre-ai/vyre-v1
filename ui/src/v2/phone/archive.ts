// Archive on a row of a list: the row slides left to show one button, the foot of the list keeps what was archived, and the sheet of
// the chat's own menu (./chatmenu.ts) says what happened and offers Undo.
import { esc as E } from '../esc.ts';
import { doneFor, factsOf } from '../chatmenu/chatmenu.ts';
import type { ChatRow } from '../shell/chat-list.ts';
import { findPage } from './chat-find.ts';
import type { Host } from './click.ts';
import type { FindResult, ThreadRow, Threads } from './types.ts';
import { NOT_DONE } from './watched.ts';

/** A row with its Archive button, which is off to the right until the row is slid or the button has the keyboard. */
export const swipeRow = (row: string, id: string, name: string, open: boolean): string =>
  `<div class="sw${open ? ' open' : ''}" data-sw="${E(id)}">${row}<button class="sw-act" data-a="rowarch" data-id="${E(id)}" aria-label="Archive ${E(name)}">Archive</button></div>`;

/** An archived row: opens as it did, with "Bring back" beside it. */
export const backRow = (row: string, id: string, name: string): string =>
  `<div class="sw-was">${row}<button class="sw-back" data-a="rowback" data-id="${E(id)}" aria-label="Bring back ${E(name)}">Bring back</button></div>`;

/** The quiet line at the foot of a list, and the archived rows under it once it is pressed; nothing when there are none. */
export const archivedFoot = (rows: string[], open: boolean): string =>
  rows.length ? `<button class="sw-foot" data-a="archlist" data-key="archived" aria-expanded="${open}">Archived, ${rows.length}</button>${open ? rows.join('') : ''}` : '';

/** The list as read, with what was archived or brought back on this screen since. A row the next read leaves out stays under Archived. */
export function marked<T extends { id: string }>(rows: readonly T[], marks: Readonly<Record<string, T>> = {}): T[] {
  const seen = new Set(rows.map((r) => r.id));
  return [...rows.map((r) => marks[r.id] ?? r), ...Object.values(marks).filter((r) => !seen.has(r.id))];
}

/** Whether the list of threads on screen is folded, and its archived rows open. Kept by project while the phone is on screen. */
export const listKeys = (project: string): { fold: string; arch: string } => ({ fold: `fold:${project}`, arch: `arch:${project}` });

/** The place the Undo sheet belongs to: it is drawn on that list and nowhere else. */
export const sheetAt = (threads: Threads | null): string => (threads ? `list:${threads.project.id}` : 'chats');

/** Archive one row of the list on screen, or bring it back. The row moves at once and returns if the server refuses. */
export async function archiveRow(h: Host, id: string, back: boolean): Promise<void> {
  const { u, D, render } = h;
  const chats = h.view() === 'find';
  const rows: Array<ThreadRow | ChatRow> = chats ? marked(D.chats.rows, D.chats.marks) : marked(D.threads?.threads ?? [], u.marks);
  const row = rows.find((r) => r.id === id);
  if (!row) return;
  const name = ('title' in row ? row.title : row.n) || 'Chat';
  const at = sheetAt(chats ? null : D.threads);
  const set = async (archived: boolean): Promise<void> => {
    const next = { ...row, archived: archived || undefined };
    if (chats) {
      D.chats = { ...D.chats, marks: { ...D.chats.marks, [id]: next as ChatRow } };
      D.find = await findPage(h.ctx().data, D.chats, u.q, true, h.ctx().now());
    } else u.marks = { ...u.marks, [id]: next as ThreadRow };
    render();
  };
  u.swiped = '';
  await set(!back);
  try {
    await h.ctx().data.act(back ? 'chatmenu.unarchive' : 'chatmenu.archive', { threadId: id });
  } catch (e) {
    u.oops = (e as { sentence?: string }).sentence ?? 'That did not work. Try again.';
    return set(back);
  }
  if (back) return;
  const facts = factsOf({ threadId: id, title: name }, D.people);
  const done = doneFor('archive', facts);
  // the same words and Undo as from inside the chat, but this is a list: closing the sheet stays on it
  u.menu = { at, facts, step: 'done', text: '', err: '', busy: false, done: { ...done, closes: false }, undone: () => set(false) };
  render();
}

/** Home: a card slides to Archive the project it belongs to. A card of no project stays as it is. */
export const cardSwipe = (html: string, id: string, name: string, project: string | undefined, open: boolean): string =>
  project ? swipeRow(html, id, name, open) : html;

/** Home's archived projects, under the cards. */
export const goneProjects = (rows: readonly { id: string; title: string }[], open: boolean): string =>
  archivedFoot(rows.map((p) => backRow(`<button class="row2" data-a="room" data-id="${E(p.id)}"><span class="r2t"><b>${E(p.title)}</b></span></button>`, p.id, p.title)), open);

/** Home's asks that were set aside, under the cards: one quiet line, and each with its way back. */
export const asideRows = (rows: readonly { id: string; title: string }[], open: boolean): string =>
  rows.length ? `<button class="sw-foot" data-a="asidelist" aria-expanded="${open}">Set aside, ${rows.length}</button>${open ? rows.map((a) => `<div class="sw-was sw-ask"><span>${E(a.title)}</span><button class="sw-back" data-a="askback" data-id="${E(a.id)}" aria-label="Bring back ${E(a.title)}">Bring back</button></div>`).join('') : ''}` : '';

/** Bring an ask back: it waits among the others again. Once it is back it leaves the shelf, even when the lists can not be read again. */
export async function askBack(h: Host, id: string): Promise<void> {
  const { u, D, render } = h;
  const { data } = h.ctx();
  let back = false;
  try {
    await data.act('phone.askBack', { ask: id });
    back = true;
    D.aside = (D.aside ?? []).filter((a) => a.id !== id);
    const [aside, asks] = await Promise.all([data.get('phone.aside', {}), data.get('phone.asks', {})]);
    D.aside = aside as typeof D.aside;
    D.asks = asks as typeof D.asks;
  } catch (e) {
    u.oops = back ? 'It is back in Needs you. The list here could not be read again.' : ((e as { sentence?: string }).sentence ?? NOT_DONE);
  }
  render();
}

/** Archive the project of a card (`id` is the card's), or bring a project back (`id` is the project's). */
export async function archiveProject(h: Host, id: string, back: boolean): Promise<void> {
  const { u, D, render } = h;
  const card = back ? undefined : D.home?.cards.find((c) => c.id === id);
  const projectId = back ? id : card?.projectId;
  if (!projectId) return;
  const { data } = h.ctx();
  const reread = async (): Promise<void> => {
    const [home, gone] = await Promise.all([data.get('phone.home', {}), data.get('phone.gone', {})]);
    D.home = home as typeof D.home;
    D.gone = gone as typeof D.gone;
    render();
  };
  u.swiped = '';
  try {
    await data.act(back ? 'chatmenu.unarchiveProject' : 'chatmenu.archiveProject', { projectId });
  } catch (e) {
    u.oops = (e as { sentence?: string }).sentence ?? 'That did not work. Try again.';
    return render();
  }
  await reread();
  if (!card) return;
  const facts = { ...factsOf({ threadId: '', title: card.n }, D.people), project: { id: projectId } as NonNullable<ReturnType<typeof factsOf>['project']> };
  u.menu = { at: 'home', facts, step: 'done', text: '', err: '', busy: false, done: doneFor('archiveproject', facts), undone: reread };
  render();
}

/** Find still shows an archived project; its row says so. */
export const markGone = (find: FindResult, rows: readonly { id: string }[]): FindResult => ({
  ...find,
  groups: find.groups.map((g) => ({ ...g, items: g.items.map((i) => {
    const to = i.open as { kind?: string; id?: string } | undefined;
    return to?.kind === "project" && rows.some((p) => p.id === to.id) ? { ...i, r: "Archived project" } : i;
  }) })),
});

/** How far a finger goes sideways before the row follows. */
const SLIDE = 32;

/** Slides rows: left shows Archive, right puts it away. A slide presses nothing, and neither does the press that puts a row back. */
export function listenForSlides(el: HTMLElement, open: () => string, set: (id: string) => void, signal: AbortSignal): void {
  let from: { x: number; y: number; id: string } | null = null;
  let slid = false;
  const show = (id: string): void => {
    set(id);
    for (const r of Array.from(el.querySelectorAll('.sw') as ArrayLike<HTMLElement>)) r.classList.toggle('open', r.dataset['sw'] === id);
  };
  el.addEventListener('pointerdown', (e) => {
    slid = false;
    const r = (e.target as Element).closest<HTMLElement>('.sw');
    from = r ? { x: e.clientX, y: e.clientY, id: r.dataset['sw'] ?? '' } : null;
  }, { signal });
  el.addEventListener('pointermove', (e) => {
    if (!from) return;
    const dx = e.clientX - from.x;
    if (Math.abs(dx) < SLIDE || Math.abs(dx) < Math.abs(e.clientY - from.y) * 1.4) return;
    show(dx < 0 ? from.id : '');
    slid = true;
    from = null;
  }, { signal });
  for (const end of ['pointerup', 'pointercancel']) el.addEventListener(end, () => void (from = null), { signal });
  el.addEventListener('click', (e) => {
    const b = e.target as Element;
    const was = open();
    // a key press has no pointer behind it, so no slide came before it
    const swallow = e.detail > 0 && (slid || (!!was && b.closest<HTMLElement>('.sw')?.dataset['sw'] === was && !b.closest('.sw-act')));
    const closing = !slid && !!was && !b.closest('.sw-act');
    slid = false;
    if (closing) show('');
    if (swallow) (e.preventDefault(), e.stopImmediatePropagation());
  }, { signal, capture: true });
}
