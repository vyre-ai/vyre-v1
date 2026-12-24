// The agent's pointer on the page, and the soft trail it leaves when it moves. Where it is comes from data (`TabInfo.pointer`): the stand-in page names the row being checked, a live page gives x and y in the frame.
import type { Item, Vw } from "./html.ts";
import type { Pointer } from "./queries.ts";

const SVG = '<svg width="20" height="24" viewBox="0 0 20 24" aria-hidden="true"><path d="M3 2v17l4.4-4 3 6.4 3.1-1.4-3-6.2 6-.2z" fill="#111" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>';

export interface PointerDeps {
  root: HTMLElement;
  vw(): Vw;
  face(k: string | undefined, size: number, state: string): string;
  quiet(): boolean;
}

export function createPointer(d: PointerDeps): { place(animate: boolean): void } {
  let last: [number, number] | null = null;
  const q = (sel: string): HTMLElement | null => d.root.querySelector<HTMLElement>(sel);
  return {
    place(animate) {
      const p = q("[data-ptr]");
      if (!p) return;
      const { state, ui, cur } = d.vw();
      const t: Item | undefined = cur;
      const pt: Pointer | undefined = t && t.web ? t.pointer : undefined;
      const on = !!state && !!t && !!pt && !state.control && !state.asleep && ui.waking !== t.id && !(t.web && t.asleep);
      const host = q(".w-pgw");
      if (!on || !pt || !host) {
        p.style.display = "none";
        last = null;
        return;
      }
      const b = host.getBoundingClientRect();
      let x = 0,
        y = 0;
      if (pt.target === "check") {
        const row = q("tr.chk td.r");
        if (!row) {
          p.style.display = "none";
          return;
        }
        const a = row.getBoundingClientRect();
        x = Math.round(a.left - b.left + 78);
        y = Math.round(a.top - b.top + a.height / 2);
      } else if (pt.x != null && pt.y != null) {
        const w = pt.w ?? 1280,
          h = pt.h ?? 800,
          k = Math.min(b.width / w, b.height / h);
        x = Math.round((b.width - w * k) / 2 + pt.x * k);
        y = Math.round((b.height - h * k) / 2 + pt.y * k);
      } else {
        p.style.display = "none";
        return;
      }
      p.style.display = "block";
      p.innerHTML = SVG + `<span class="w-pf">${d.face(pt.agent, 16, "working")}</span>`; // standard-ok: the face is built by html.ts from esc()'d values
      p.style.transition = !animate || d.quiet() || !last ? "none" : "";
      p.style.transform = `translate(${x}px,${y}px)`;
      if (animate && !d.quiet() && last) {
        const dx = x - last[0],
          dy = y - last[1],
          ln = Math.hypot(dx, dy);
        if (ln > 24) host.insertAdjacentHTML("beforeend", `<i class="w-trail" style="left:${last[0] + 2}px;top:${last[1] + 2}px;width:${Math.round(ln)}px;transform:rotate(${Math.atan2(dy, dx)}rad)"></i>`); // standard-ok: numbers computed here, no data text
      }
      last = [x, y];
    },
  };
}
