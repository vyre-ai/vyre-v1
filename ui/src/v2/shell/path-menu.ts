// The menu behind an arrow of the breadcrumb: rows to jump to, with a box to narrow them when there are many. Pure markup; every value from data goes through esc().
import { esc } from "../esc.ts";
import { knownName } from "../faces/shapes.ts";
import type { PathRow } from "./path-rows.ts";
import { faceHtml, ic } from "./util.ts";

/** More rows than this and typing narrows them. */
export const FILTER_FROM = 8;

export interface PathMenu {
  key: string;
  x: number;
  y: number;
  q: string;
  /** null while the list is being read. */
  rows: PathRow[] | null;
  /** The window whose chat options are offered under the list. */
  options?: string;
}

export const shownRows = (m: PathMenu): Array<{ row: PathRow; n: number }> => {
  const q = m.q.trim().toLowerCase();
  return (m.rows ?? []).map((row, n) => ({ row, n })).filter((r) => !q || r.row.name.toLowerCase().includes(q));
};

/** Last in the list under an agent's pill: what the chat itself can do. */
const optionsRow = (m: PathMenu): string =>
  m.options === undefined ? "" : `<button role="menuitem" data-act="path-options" data-id="${esc(m.options)}"><span class="x7-wm" aria-hidden="true">${ic("more")}</span><span class="x7-wn">Chat options</span></button>`;

export function pathListHtml(m: PathMenu): string {
  if (m.rows === null) return `<p class="x7-pnone">Reading</p>`;
  const shown = shownRows(m);
  if (!shown.length) return `<p class="x7-pnone">${m.q ? "Nothing by that name" : "Nothing in here yet"}</p>` + optionsRow(m);
  let group = "";
  return shown
    .map(({ row, n }) => {
      const head = row.group && row.group !== group ? `<div class="x7-wh" role="presentation">${esc(row.group)}</div>` : "";
      group = row.group ?? group;
      const mark = row.face ? faceHtml({ id: row.face, name: knownName(row.face) ?? "", state: "working" }, 20) : ic(row.icon ?? "compose");
      return `${head}<button role="menuitem" data-act="path-go" data-id="${n}"${row.here ? ` aria-current="true"` : ""}><span class="x7-wm" aria-hidden="true">${mark}</span><span class="x7-wn" dir="auto">${esc(row.name)}</span>${row.asks ? `<span class="x7-ws am">Asks you</span>` : ""}</button>`;
    })
    .join("") + optionsRow(m);
}

export function pathMenuHtml(m: PathMenu): string {
  const filter = (m.rows?.length ?? 0) > FILTER_FROM ? `<input class="x7-pathq" type="text" placeholder="Type to find" aria-label="Type to find" value="${esc(m.q)}" autocomplete="off">` : "";
  return `<div class="sg-menu x7-pathm" style="left:${Math.round(m.x)}px;top:${Math.round(m.y)}px;right:auto">${filter}<div class="x7-pathl" role="menu" aria-label="Go to">${pathListHtml(m)}</div></div>`;
}
