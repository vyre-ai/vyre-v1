// The work of one agent as a sheet over the phone's chat: how it comes and goes, the finger that drags it shut, and Tab kept inside it.
// Which work is open, and whether it is, stays with ./writing.ts.
import { h, type VNode } from '../room/vnode.ts';
import { workPanel, type WorkRun } from '../room/dock.ts';

interface Drag {
  id: number;
  y: number;
  dy: number;
  sheet: HTMLElement;
}

/** The work of one agent as a sheet from the bottom, with a scrim over the chat; the panel still fills the screen so the chat below does not move. */
export function sheetPanel(r: WorkRun): VNode {
  const panel = workPanel(r);
  const title = panel.attrs?.['aria-label'] ?? '';
  return h(
    'aside',
    { cls: 'wk-panel wk-sheet-wrap ' + r.state, data: { key: panel.data?.['key'] ?? 'wk-panel:' + r.id, id: r.id }, attrs: { 'aria-label': title } },
    h('div', { cls: 'wk-scrim', act: 'work-close', data: { key: 'wk-scrim' }, attrs: { 'aria-hidden': 'true' } }),
    h(
      'div',
      { cls: 'wk-sheet', data: { key: 'wk-sheet' }, attrs: { role: 'dialog', 'aria-modal': 'true', 'aria-label': title, tabindex: '-1', 'data-closes': '.v2-phone .wk-scrim' } },
      h('div', { cls: 'wk-grip', attrs: { 'aria-hidden': 'true' } }, h('i', null)),
      ...panel.children,
    ),
  );
}

export function createWorkSheet(doc: Document, host: { /** dragged far enough down: it shuts, and leaves from where the finger let go */ close(fromY: number): void }) {
  /** a finger dragging the work sheet down */
  let drag: Drag | null = null;
  const SHEET_MS = 500;
  const SHEET_EASE = 'cubic-bezier(.32,.72,0,1)';

  const still = (): boolean => !!doc.defaultView?.matchMedia('(prefers-reduced-motion: reduce)').matches || doc.documentElement.hasAttribute('data-vf-still');

  /** The sheet comes up once when it is first put on the page; later redraws only change its rows. */
  const enterSheet = (panel: Element): void => {
    if (still()) return;
    const sheet = panel.querySelector<HTMLElement>('.wk-sheet');
    const scrim = panel.querySelector<HTMLElement>('.wk-scrim');
    if (sheet && typeof sheet.animate === 'function') sheet.animate([{ transform: 'translateY(100%)' }, { transform: 'translateY(0)' }], { duration: SHEET_MS, easing: SHEET_EASE });
    if (scrim && typeof scrim.animate === 'function') scrim.animate([{ opacity: '0' }, { opacity: '1' }], { duration: 300, easing: 'ease-out' });
  };

  /** The sheet slides down and fades out on the page once the real one is closed, so it leaves the same way it came, and catches no press. */
  const leaveSheet = (panel: Element, host: Element, fromY: number): void => {
    if (still()) return;
    const start = panel.querySelector<HTMLElement>('.wk-sheet');
    if (!start || typeof start.animate !== 'function') return;
    const ghost = panel.cloneNode(true) as HTMLElement;
    ghost.classList.add('wk-leaving');
    ghost.setAttribute('aria-hidden', 'true');
    ghost.setAttribute('inert', '');
    for (const node of [ghost, ...Array.from(ghost.querySelectorAll<HTMLElement>('*'))]) {
      delete node.dataset['key'];
      delete node.dataset['act'];
      delete node.dataset['a'];
      delete node.dataset['closes'];
    }
    host.appendChild(ghost);
    const sheet = ghost.querySelector<HTMLElement>('.wk-sheet');
    const scrim = ghost.querySelector<HTMLElement>('.wk-scrim');
    if (sheet) {
      sheet.style.transform = '';
      sheet.style.transition = '';
    }
    let gone = false;
    let left = 0;
    const done = (): void => {
      if (gone) return;
      gone = true;
      ghost.remove();
    };
    const tick = (): void => {
      if (--left <= 0) done();
    };
    const run = (el: HTMLElement | null, frames: Keyframe[]): void => {
      if (!el) return;
      left++;
      const a = el.animate(frames, { duration: SHEET_MS, easing: SHEET_EASE, fill: 'forwards' });
      a.addEventListener('finish', tick);
      a.addEventListener('cancel', done);
    };
    run(sheet, [{ transform: `translateY(${fromY}px)` }, { transform: 'translateY(100%)' }]);
    run(scrim, [{ opacity: '1' }, { opacity: '0' }]);
    if (!left) done();
  };

  const reapplyDrag = (): void => {
    if (!drag) return;
    drag.sheet.style.transition = 'none';
    drag.sheet.style.transform = `translateY(${drag.dy}px)`;
  };

  const onDragMove = (e: PointerEvent): void => {
    if (!drag || e.pointerId !== drag.id) return;
    const dy = Math.max(0, e.clientY - drag.y);
    drag.dy = dy;
    drag.sheet.style.transition = 'none';
    drag.sheet.style.transform = `translateY(${dy}px)`;
    if (e.cancelable) e.preventDefault();
  };

  const stopDrag = (): void => {
    if (drag) {
      drag.sheet.style.transition = '';
      drag.sheet.style.transform = '';
    }
    drag = null;
    doc.removeEventListener('pointermove', onDragMove);
    doc.removeEventListener('pointerup', onDragUp);
    doc.removeEventListener('pointercancel', onDragCancel);
  };

  const endDrag = (id: number, allowClose: boolean): void => {
    const d = drag;
    if (!d || d.id !== id) return;
    stopDrag();
    const sheet = d.sheet;
    if (!allowClose || d.dy <= 0) return;
    const height = sheet.getBoundingClientRect().height;
    if (d.dy > 64 || d.dy > height * 0.25) {
      host.close(d.dy);
      return;
    }
    if (still() || typeof sheet.animate !== 'function') return;
    sheet.animate([{ transform: `translateY(${d.dy}px)` }, { transform: 'translateY(0)' }], { duration: 180, easing: 'cubic-bezier(.2,.9,.3,1)' });
  };

  const onDragUp = (e: PointerEvent): void => endDrag(e.pointerId, true);
  const onDragCancel = (e: PointerEvent): void => endDrag(e.pointerId, false);

  const down = (e: PointerEvent): void => {
    if (e.button !== 0) return;
    const target = e.target as Element | null;
    if (!target || typeof target.closest !== 'function' || target.closest('button, a, input, textarea, select')) return;
    const sheet = target.closest<HTMLElement>('.wk-sheet');
    if (!sheet) return;
    const body = target.closest<HTMLElement>('.wk-body');
    if (body && body.scrollTop > 0) return;
    stopDrag();
    drag = { id: e.pointerId, y: e.clientY, dy: 0, sheet };
    doc.addEventListener('pointermove', onDragMove);
    doc.addEventListener('pointerup', onDragUp);
    doc.addEventListener('pointercancel', onDragCancel);
  };

  /** The buttons inside the open sheet: what Tab may reach while the sheet is over the chat. */
  const sheetFocusables = (sheet: HTMLElement): HTMLElement[] =>
    Array.from(sheet.querySelectorAll<HTMLElement>('button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')).filter(
      (n) => !n.hasAttribute('hidden') && n.getClientRects().length > 0,
    );

  const keepTab = (sheet: HTMLElement, e: KeyboardEvent): void => {
    const items = sheetFocusables(sheet);
    e.preventDefault();
    e.stopImmediatePropagation();
    if (!items.length) {
      sheet.focus({ preventScroll: true });
      return;
    }
    const here = doc.activeElement instanceof HTMLElement ? items.indexOf(doc.activeElement) : -1;
    const next = here === -1 ? (e.shiftKey ? items[items.length - 1]! : items[0]!) : items[(here + (e.shiftKey ? -1 : 1) + items.length) % items.length]!;
    next.focus({ preventScroll: true });
  };

  return { enter: enterSheet, leave: leaveSheet, down, reapply: reapplyDrag, stop: stopDrag, keepTab };
}
