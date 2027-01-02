// How wide each column must be to show what it holds, measured in the page's own font.
import { shownText } from "./draw.ts";
import { CHECK_W, type Model } from "./model.ts";

/** The most a column other than the first grows for one long value; its heading may take it further. */
const CAP = 320;
/** A cell's padding; the sort arrow and gap beside a heading; the face or open arrow beside a value. */
const PAD = 24;
const ARROW = 16;
const MARK = 28;
const FLOOR = 72;
/** A long column gives up room down to this before the table scrolls. */
const LONG = 200;

let pen: CanvasRenderingContext2D | null = null;

export function fitWidths(m: Model, root: HTMLElement): number[] {
  pen ??= document.createElement("canvas").getContext("2d");
  const st = getComputedStyle(root);
  if (pen) pen.font = `${st.fontWeight} ${st.fontSize} ${st.fontFamily}`;
  const wide = (text: string): number => Math.ceil(pen?.measureText(text).width ?? 0);
  const rows = m.shown.slice(0, 200);
  const need = m.cols.map((c, i) => {
    let held = 0;
    for (const row of rows) held = Math.max(held, wide(shownText(c, row)) + PAD + (i === 0 || m.opts.cell?.(row, c)?.face ? MARK : 0));
    return Math.max(FLOOR, wide(c.title) + PAD + ARROW, i === 0 ? held : Math.min(held, CAP)) + (i === m.cols.length - 1 ? (m.opts.headEnd ?? 0) : 0);
  });
  return squeeze(need, m.cols.map((c, i) => Math.max(LONG, wide(c.title) + PAD + ARROW + (i === m.cols.length - 1 ? (m.opts.headEnd ?? 0) : 0))), root.clientWidth - (m.opts.checkable ? parseInt(CHECK_W, 10) : 0));
}

/** When shortening the longest columns (never the first) is enough to fit the room, shorten them; else leave all, and the table scrolls. */
function squeeze(need: number[], least: number[], room: number): number[] {
  let over = need.reduce((n, w) => n + w, 0) - room;
  const spare = need.reduce((n, w, i) => n + (i > 0 ? Math.max(0, w - least[i]!) : 0), 0);
  if (room <= 0 || over <= 0 || over > spare) return need;
  const out = [...need];
  while (over > 0) {
    let at = -1;
    for (let i = 1; i < out.length; i++) if (out[i]! > least[i]! && (at < 0 || out[i]! > out[at]!)) at = i;
    const cut = Math.min(over, out[at]! - least[at]!);
    out[at] = out[at]! - cut;
    over -= cut;
  }
  return out;
}

/** Past the room there is, the heading, the rows and the totals are as wide as the columns, so the table scrolls sideways. */
export function holdWidth(m: Model, parts: readonly HTMLElement[]): void {
  const least = m.fit ? m.fit.reduce((n, w) => n + w, m.opts.checkable ? parseInt(CHECK_W, 10) : 0) : 0;
  for (const p of parts) p.style.minWidth = least ? `${least}px` : "";
}
