// Typing in the add field, moving a step by its grip (pointer or arrow keys), and the reading line under the timeline.
import type { SurfaceCtx } from '../surface.ts';
import { loopById } from './views.ts';
import { readout, undBlock } from './board.ts';
import { parse } from './words.ts';
import type { Host } from './host.ts';
import type { Actions } from './host.ts';
import { moveStep as move } from './actions.ts';

export function makeDrag(h: Host, a: Actions) {
  const { el, emit, open, act, R, lost } = h;
  const S = h.S;
  const c = (): SurfaceCtx => h.ctx();
  void [el, emit, open, act, R, lost, S, c];
  const { saveSteps } = a;
  const input = (e: Event): void => {
    if (!S) return;
    const t = e.target as HTMLInputElement;
    const d = t.dataset;
    if (d['in'] === 'add') {
      S.board.addText = t.value;
      const u = parse(t.value);
      const n = el.querySelector('[data-und]');
      if (n) n.innerHTML = undBlock(u); // standard-ok: every value is escaped with E() where the markup is built
      const g = el.querySelector<HTMLButtonElement>('[data-a=addgo]');
      if (g) g.disabled = !u;
    } else if (d['in'] === 'ask') S.askText[d['id'] ?? ''] = t.value;
  };

  const keydown = (e: KeyboardEvent): void => {
    if (!S) return;
    const t = e.target as HTMLElement;
    const d = t.dataset ?? {};
    if (e.key === 'Enter' && d['in'] === 'add') {
      e.preventDefault();
      const g = el.querySelector<HTMLButtonElement>('[data-a=addgo]');
      if (g && !g.disabled) g.click();
    }
    if (e.key === 'Escape' && S.board.add) {
      S.board.add = false;
      R();
    }
    const g = (t.closest?.('[data-a=grip]') ?? null) as HTMLElement | null;
    if (g && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault();
      const l = loopById(S, g.dataset['id'] ?? '');
      const i = Number(g.dataset['i']);
      const dd = e.key === 'ArrowUp' ? -1 : 1;
      if (!l?.steps || i + dd < 0 || i + dd >= l.steps.list.length) return;
      move(l, i, i + dd);
      emit({ type: 'movestep', id: l.id });
      saveSteps(l);
      R();
      el.querySelectorAll<HTMLElement>('[data-a=grip]').forEach((x) => {
        if (x.dataset['id'] === l.id && Number(x.dataset['i']) === i + dd) x.focus();
      });
    }
  };

  const pointerdown = (e: PointerEvent): void => {
    if (!S) return;
    const g = (e.target as HTMLElement).closest<HTMLElement>('[data-a=grip]');
    if (!g || e.button) return;
    const list = el.querySelector('[data-steps]');
    const row = g.closest<HTMLElement>('.rn-lstep');
    if (!list || !row) return;
    const rows = Array.from(list.children) as HTMLElement[];
    const from = rows.indexOf(row);
    const rects = rows.map((r) => r.getBoundingClientRect());
    const h = rects[from]?.height ?? 0;
    const y0 = e.clientY;
    let to = from;
    row.classList.add('drag');
    g.setPointerCapture(e.pointerId);
    e.preventDefault();
    for (const r of rows) if (r !== row) r.style.transition = 'transform .16s ease';
    const mv = (ev: PointerEvent): void => {
      const dy = ev.clientY - y0;
      row.style.transform = `translateY(${dy}px)`;
      const c = (rects[from]?.top ?? 0) + h / 2 + dy;
      let tt = from;
      rects.forEach((r, i) => {
        if (i !== from && ((i < from && c < r.top + r.height / 2) || (i > from && c > r.top + r.height / 2))) tt = i < from ? Math.min(tt, i) : Math.max(tt, i);
      });
      to = tt;
      rows.forEach((r, i) => {
        if (r === row) return;
        r.style.transform = from < to && i > from && i <= to ? `translateY(${-h}px)` : from > to && i >= to && i < from ? `translateY(${h}px)` : '';
      });
    };
    const up = (): void => {
      g.removeEventListener('pointermove', mv);
      g.removeEventListener('pointerup', up);
      g.removeEventListener('pointercancel', up);
      if (to !== from && S) {
        const l = loopById(S, g.dataset['id'] ?? '');
        if (l) {
          move(l, from, to);
          emit({ type: 'movestep', id: l.id });
          saveSteps(l);
        }
      }
      R();
    };
    g.addEventListener('pointermove', mv);
    g.addEventListener('pointerup', up);
    g.addEventListener('pointercancel', up);
  };

  const mouseover = (e: MouseEvent): void => {
    if (!S) return;
    const b = ((e.target as HTMLElement).closest?.('[data-a=tick]') ?? null) as HTMLElement | null;
    if (!b || !el.contains(b)) return;
    const sel = { l: b.dataset['l'] ?? '', i: Number(b.dataset['i']) };
    S.board.sel = sel;
    const r = el.querySelector('[data-read]');
    if (r) r.innerHTML = readout(S, sel); // standard-ok: every value is escaped with E() where the markup is built
    el.querySelectorAll('.rn-tk.on').forEach((x) => x.classList.remove('on'));
    b.classList.add('on');
  };

  return { input, keydown, pointerdown, mouseover };
}
