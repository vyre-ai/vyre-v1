// The page as a short list of block descriptions, and the rules that change it: check, ask and arrange (split from canvas.ts).
import { icon } from "./dom.ts";
import type { BlockData, CBlock } from "./types.ts";

export type D = BlockData;

export const I = {
  chev: icon('<path d="M6.5 4.5L10 8l-3.5 3.5"/>'),
  play: icon('<path d="M5 3.5l7 4.5-7 4.5z"/>', 1.4),
};
export const P_LOCK = icon('<rect x="3.5" y="7" width="9" height="6.5" rx="1.8"/><path d="M5.5 7V5.2a2.5 2.5 0 0 1 5 0V7"/>');
export const P_CHEV = icon('<path d="M4.5 6.5L8 10l3.5-3.5"/>');
export const P_TICK = icon('<path d="M3.5 8.5l3 3 6-7"/>', 1.8);
export const GRIP = '<svg class="ic" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><circle cx="5.5" cy="4" r="1.3"/><circle cx="10.5" cy="4" r="1.3"/><circle cx="5.5" cy="8" r="1.3"/><circle cx="10.5" cy="8" r="1.3"/><circle cx="5.5" cy="12" r="1.3"/><circle cx="10.5" cy="12" r="1.3"/></svg>';

export const ADPIC: Record<string, string> = {
  cal: '<g class="pb"><rect x="52" y="12" width="12" height="9" rx="2"/><rect x="68" y="12" width="12" height="9" rx="2"/><rect x="84" y="12" width="12" height="9" rx="2"/><rect x="100" y="12" width="12" height="9" rx="2"/><rect x="52" y="25" width="12" height="9" rx="2"/><rect x="84" y="25" width="12" height="9" rx="2"/><rect x="100" y="25" width="12" height="9" rx="2"/></g><rect class="pa" x="68" y="25" width="12" height="9" rx="2"/><g class="pb"><rect x="52" y="38" width="12" height="9" rx="2"/><rect x="68" y="38" width="12" height="9" rx="2"/><rect x="84" y="38" width="12" height="9" rx="2"/></g>',
  desk: '<circle class="pa" cx="82" cy="26" r="8"/><path class="pa" d="M66 52a16 16 0 0 1 32 0z"/><rect class="pb" x="44" y="50" width="68" height="8" rx="2"/><rect class="pb" x="52" y="40" width="14" height="10" rx="2"/>',
  chairs: '<rect class="pb" x="50" y="18" width="22" height="22" rx="5"/><rect class="pa" x="50" y="42" width="26" height="9" rx="3"/><rect class="pb" x="86" y="18" width="22" height="22" rx="5"/><rect class="pa" x="82" y="42" width="26" height="9" rx="3"/>',
  wait: '<g class="pb"><rect x="48" y="14" width="18" height="12" rx="3"/><rect x="70" y="14" width="18" height="12" rx="3"/><rect x="92" y="14" width="18" height="12" rx="3"/><rect x="48" y="30" width="18" height="12" rx="3"/><rect x="92" y="30" width="18" height="12" rx="3"/><rect x="48" y="46" width="18" height="12" rx="3"/><rect x="70" y="46" width="18" height="12" rx="3"/></g><rect class="pa" x="70" y="30" width="18" height="12" rx="3"/>',
  phone: '<rect class="pb" x="64" y="8" width="28" height="52" rx="6"/><rect class="pa" x="68" y="16" width="20" height="8" rx="3"/><rect class="pa" x="76" y="28" width="12" height="8" rx="3" opacity=".5"/><rect class="pa" x="68" y="40" width="20" height="8" rx="3"/>',
};

export const WIDTHS = [3, 4, 6, 8, 12];
export const MINW: Record<string, number> = { number: 3, line: 6, bars: 3, table: 6, board: 8, list: 3, cards: 6, places: 3, timeline: 4, text: 4, media: 3, action: 3 };
export const KIT_TYPES = ["number", "line", "bars", "table", "board", "list", "cards", "places", "timeline", "text", "media", "action"];
export const TYPE_NAME: Record<string, string> = {
  number: "Number", line: "Line", bars: "Bars", table: "Table", board: "Board", list: "List", cards: "Cards", places: "Places", timeline: "Timeline", text: "Text", media: "Media", action: "Action",
};
export const ASKED = "Drop the pipeline. Show replies by hour instead.";

/* ================= the rules, pure ================= */
export function check(spec: CBlock[]): string[] {
  const bad: string[] = [];
  let row = 0;
  let n = 0;
  spec.forEach((b) => {
    if (!TYPE_NAME[b.t]) bad.push(b.id + ": unknown type " + b.t);
    if (!WIDTHS.includes(b.w)) bad.push(b.id + ": width " + b.w);
    if (!b.title || b.title.split(/\s+/).length > 4) bad.push(b.id + ": title over four words");
    if (!b.src) bad.push(b.id + ": no source");
    if (row + b.w > 12) {
      row = 0;
      n = 0;
    }
    row += b.w;
    n++;
    if (n > 3) bad.push(b.id + ": four blocks in a row");
  });
  return bad;
}
/** A row never passes twelve and never holds four: true when a list keeps both. */
export function rowsOk(spec: CBlock[]): boolean {
  let row = 0;
  let n = 0;
  let ok = true;
  spec.forEach((b) => {
    if (row + b.w > 12) {
      row = 0;
      n = 0;
    }
    row += b.w;
    n++;
    if (n > 3) ok = false;
  });
  return ok;
}
export const clone = (a: CBlock[]): CBlock[] => a.map((b) => ({ ...b }));
export const stepW = (b: CBlock, dir: number): number => {
  const ws = WIDTHS.filter((w) => w >= (MINW[b.t] ?? 3));
  const i = ws.indexOf(b.w);
  return ws[i + dir] ?? b.w;
};
export const hitOf = (b: CBlock, q: string): boolean =>
  b.title.toLowerCase().split(/\s+/).filter((w) => w.length > 3).some((w) => q.includes(w.replace(/’s$/, ""))) ||
  new RegExp("\\b" + (TYPE_NAME[b.t] ?? "").toLowerCase() + "\\b").test(q) ||
  (b.id === "pipeline" && /pipeline|board/.test(q));

export interface AskResult {
  before: CBlock[];
  spec: CBlock[];
  fresh: string[];
  did: string[];
}
/** Turn a sentence into a change to the list. `blocks` is every block the page knows, `pool` the ids that may be asked back. */
export function askSpec(spec0: CBlock[], text: string, blocks: Record<string, Omit<CBlock, "id">>, pool: string[]): AskResult | null {
  const before = clone(spec0);
  let spec = clone(spec0);
  const fresh: string[] = [];
  let gone = -1;
  const did: string[] = [];
  const mk = (k: string): CBlock => ({ id: k, ...(blocks[k] as Omit<CBlock, "id">) });
  const sentences = text.split(/[.!?;\n]+/).map((x) => x.trim().toLowerCase()).filter(Boolean);
  sentences.forEach((q) => {
    const wantDrop = /\b(drop|remove|hide|delete|take out|lose)\b/.test(q);
    const size = /\b(wider|bigger|larger)\b/.test(q) ? 1 : /\b(narrower|smaller)\b/.test(q) ? -1 : 0;
    const wantAdd = /\b(show|add|bring back|put back|restore|include)\b/.test(q) && !wantDrop && !size;
    if (size) {
      spec.forEach((b) => {
        if (hitOf(b, q)) {
          const w = stepW(b, size);
          const old = b.w;
          b.w = w;
          if (w === old || !rowsOk(spec)) b.w = old;
          else {
            did.push((size > 0 ? "widened " : "narrowed ") + b.title);
            fresh.push(b.id);
          }
        }
      });
    } else if (wantDrop) {
      const dropped = new Set<string>();
      spec.forEach((b, i) => {
        if (hitOf(b, q)) {
          if (gone < 0) gone = i;
          did.push("dropped " + b.title);
          dropped.add(b.id);
        }
      });
      spec = spec.filter((b) => !dropped.has(b.id));
    } else if (wantAdd) {
      const kwOf = (k: string): RegExp | null =>
        k === "hours" ? /hour|time of day/ : k === "pipeline" ? /pipeline|board|stages?/ : k === "rate" ? /rate|subject/ : k === "places" ? /where|places|cities/ : blocks[k]?.kw ? new RegExp(blocks[k]?.kw as string) : null;
      const id = pool.find((k) => !spec.some((b) => b.id === k) && kwOf(k)?.test(q));
      if (id) {
        const nb = mk(id);
        const at = gone >= 0 ? Math.min(gone, spec.length) : Math.max(0, spec.length - 1);
        spec.splice(at, 0, nb);
        fresh.push(id);
        did.push("added " + nb.title);
        gone = -1;
      }
    }
  });
  if (!did.length) return null;
  return { before, spec, fresh, did };
}
/** The person's own changes: Wider, Narrower, Remove, move. A new list, or null when a rule would break. */
export function arrangeSpec(spec: CBlock[], how: string, id: string, to?: string | null, after?: boolean): { spec: CBlock[]; did: string } | null {
  const i = spec.findIndex((b) => b.id === id);
  if (i < 0) return null;
  const n = clone(spec);
  if (how === "remove") {
    const b = n.splice(i, 1)[0] as CBlock;
    return { spec: n, did: "removed " + b.title };
  }
  if (how === "wider" || how === "narrower") {
    const b = n[i] as CBlock;
    const w = stepW(b, how === "wider" ? 1 : -1);
    if (w === b.w) return null;
    b.w = w;
    return rowsOk(n) ? { spec: n, did: (how === "wider" ? "widened " : "narrowed ") + b.title } : null;
  }
  if (how === "move") {
    const j = n.findIndex((b) => b.id === to);
    if (j < 0 || j === i) return null;
    const b = n.splice(i, 1)[0] as CBlock;
    const k = n.findIndex((x) => x.id === to) + (after ? 1 : 0);
    n.splice(k, 0, b);
    if (n.map((x) => x.id).join() === spec.map((x) => x.id).join()) return null;
    return rowsOk(n) ? { spec: n, did: "moved " + b.title } : null;
  }
  return null;
}

/* ================= block renderers: one per type ================= */
