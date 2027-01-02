import type { Dyn } from "./dyn.ts";
import { esc as E } from "./esc.ts";
import type { Surface } from "../surface.ts";
void (null as unknown as Surface);

/** Where to scroll for a section whose line is `row` px down the page, with `gap` px of space above it, in a view `height` px tall. */
export function revealAt(row: number, gap: number, height: number): number {
  return row < height * 0.4 ? 0 : Math.round(row - gap);
}

/** Part of settings.ts, moved out to keep each file under 400 lines. `c` carries what these functions use from the surface's closure. */
export function makePartsIcons(c: Dyn) {
  const { P } = c;

/* An opened section near the top leaves the page at its top; one further down is lined up so the edge falls between two lines. */
function reveal(el: Dyn) {
  const t = el.querySelector('.vs-s.on'); if (!t) return;
  const box = t.getBoundingClientRect(), before = t.previousElementSibling?.getBoundingClientRect().bottom;
  el.scrollTop = revealAt(box.top - el.getBoundingClientRect().top + el.scrollTop, before === undefined ? 0 : Math.max(0, box.top - before), el.clientHeight);
}

/* standard actions are icons with a tooltip (L56): copy, undo, remove */
const ICONS: Record<string, Dyn> = { Copy: P('<rect x="5.5" y="5.5" width="7.5" height="8" rx="1.6"/><path d="M10.5 5.5V4A1.5 1.5 0 009 2.5H4.5A1.5 1.5 0 003 4v5.5A1.5 1.5 0 004.5 11H5.5"/>'), Copied: P('<path d="M3.5 8.4l2.9 2.9 6-6.6"/>'), Undo: P('<path d="M6.5 4L3 7.5 6.5 11"/><path d="M3.5 7.5H10a3 3 0 010 6H8"/>'), Done: P('<path d="M4 4l8 8M12 4l-8 8"/>'), Remove: P('<path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8h5.8l.6-8"/>') };

function iconize(el: Dyn) {
  el.querySelectorAll('.vs-w[data-a], .vg-btn[data-a]').forEach((b: Dyn) => {
    const t = b.textContent.trim(), a = b.dataset.a;
    const k = a === 'x-setuprenew' ? 'Renew' : a === 'x-setupagain' ? 'Give again' : a === 'copy' ? (t === 'Copied' ? 'Copied' : 'Copy') : (t === 'Done' && (a === 'closepart' || a === 'storedone') ? 'Done' : t === 'Undo' ? 'Undo' : (t === 'Remove' && a !== 'rmgo' && a !== 'airmgo') ? 'Remove' : null);
    if (!k || !ICONS[k]) return;
    b.innerHTML = ICONS[k]; b.title = k === 'Copied' ? 'Copied' : k === 'Done' ? 'Close' : k; b.setAttribute('aria-label', b.title); b.classList.add('vs-ic'); // standard-ok: ICONS holds fixed icon markup, no data
  });
}
  return { reveal, ICONS, iconize };
}
