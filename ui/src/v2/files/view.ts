// The markup of Files, ported from prototypes/next-things (Things, files). Pure: what is on screen in, HTML out. Every name, place and picture comes from the product and goes through esc().
import { esc } from "../esc.ts";
import { faceSvg } from "../faces/draw.ts";
import { COLOURS, recipe } from "../faces/shapes.ts";
import { folderArt, preview } from "./preview.ts";
import type { Peek } from "./preview.ts";
import type { Node } from "./queries.ts";

export interface Person {
  name: string;
  agent: boolean;
}

export interface Look {
  now: number;
  peeks: ReadonlyMap<string, Peek>;
  /** Up to two small pictures for a folder, by folder id. */
  inside: ReadonlyMap<string, readonly Node[]>;
  who: ReadonlyMap<string, Person>;
  /** The thing whose name is being typed. */
  renaming?: string | undefined;
}

const icon = (d: string, s = 20): string =>
  `<svg viewBox="0 0 24 24" width="${s}" height="${s}" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
export const GRID = icon('<rect x="4.5" y="4.5" width="6" height="6" rx="1.5"/><rect x="13.5" y="4.5" width="6" height="6" rx="1.5"/><rect x="4.5" y="13.5" width="6" height="6" rx="1.5"/><rect x="13.5" y="13.5" width="6" height="6" rx="1.5"/>');
export const ADD = icon('<path d="M12 15.500V4.500M7.500 9L12 4.500 16.5 9M5 15.500v2.300a1.700 1.700 0 0 0 1.700 1.700h10.600a1.700 1.700 0 0 0 1.700-1.700v-2.300"/>');
export const PLUS = icon('<path d="M12 5v14M5 12h14"/>');
export const ROWS = icon('<path d="M5 7h14M5 12h14M5 17h14"/>');
export const SHARE = '<svg viewBox="0 0 18 18" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="7" cy="6.5" r="2.6"/><path d="M2.800 14.500c.5-3 2-4.2 4.200-4.2 1.300 0 2.300.4 3.100 1.300M13.500 9.500v5M11 12h5"/></svg>';
const DRIVE = icon('<path d="M7.2 18a4.2 4.2 0 0 1-.5-8.370 5.500 5.500 0 0 1 10.6 1.100A3.700 3.700 0 0 1 16.8 18z"/>');
const TABLE = icon('<rect x="4" y="5" width="16" height="14" rx="2"/><path d="M4 10h16M4 14.500h16M10 10v9"/>');
export const FOLDER = icon('<path d="M3.5 7.500a2 2 0 0 1 2-2h4l2 2.200h7a2 2 0 0 1 2 2v7.300a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/>', 22);

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export function when(at: number, now: number): string {
  const m = Math.max(0, Math.round((now - at) / 60_000));
  if (m < 1) return "Just now";
  if (m < 60) return `${m} min ago`;
  if (m < 1440) return `${Math.round(m / 60)} h ago`;
  // from here on it is days on this device's calendar, not hours counted back
  const d = new Date(at);
  const today = new Date(now);
  if (d.toDateString() === new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1).toDateString()) return "Yesterday";
  return `${d.getDate()} ${MONTHS[d.getMonth()]}${d.getFullYear() === today.getFullYear() ? "" : ` ${d.getFullYear()}`}`;
}

const plural = (n: number, one: string, many: string): string => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
export function caption(n: Node, now: number): string {
  if (n.kind === "folder") {
    const dirs = n.folders ?? 0;
    const files = (n.count ?? 0) - dirs;
    return [dirs ? plural(dirs, "folder", "folders") : "", files > 0 ? plural(files, "file", "files") : ""].filter(Boolean).join(", ") || (n.from ? "" : "Empty"); // a connected folder nobody has read yet may not be empty
  }
  if (n.kind === "company") return n.count ? "Lists and shared files" : "Empty";
  if (n.kind === "list") return plural(n.count ?? 0, "row", "rows");
  if (n.kind === "drive" || n.kind === "database") return n.away ? "No answer" : (n.from ?? "");
  if (n.kind === "dbtable") return "Table";
  return n.at === undefined ? "" : when(n.at, now);
}

function maker(n: Node, look: Look, size: number): string {
  const p = n.by ? look.who.get(n.by) : undefined;
  if (!n.by || !p) return "";
  if (p.agent) return `<span class="vf v2-faces" role="img" aria-label="${esc(p.name)}" style="width:${size}px;height:${size}px">${faceSvg(n.by, size)}</span>`;
  return `<span class="pp" role="img" aria-label="${esc(p.name)}" style="--s:${size}px">${esc(p.name.split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase())}</span>`;
}

/** Only folders and files that are not kept in place by the product can be renamed, moved or deleted. */
export const movable = (n: Node): boolean => (n.kind === "folder" || n.kind === "file") && !n.fixed;
const DOTS = '<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>';
/** What can be changed also carries a button for its menu, so nobody has to know about the right click. */
const withMore = (n: Node, look: Look, thing: string): string =>
  movable(n) && look.renaming !== n.id ? `<div class="th">${thing}<button class="ib dots" data-a="dots" data-id="${esc(n.id)}" aria-label="More for ${esc(n.name)}" aria-haspopup="menu" title="More">${DOTS}</button></div>` : thing;

const takes = (n: Node): boolean => n.kind === "folder" || n.kind === "drive";
const attrs = (n: Node): string => `data-a="open" data-kind="${n.kind}" data-id="${esc(n.id)}" data-name="${esc(n.name)}"${takes(n) ? " data-drop" : ""}${n.fixed ? " data-fixed" : ""}`;
const sub = (n: Node, look: Look, where: boolean): string => (where && n.where ? `In ${esc(n.where)}` : `<span${n.away ? ' class="am"' : ""}>${esc(caption(n, look.now))}</span>`);
const named = (n: Node, look: Look): string => (look.renaming === n.id ? `<input class="rn" value="${esc(n.name)}" aria-label="Name" spellcheck="false" autocomplete="off">` : `<b>${esc(n.name)}</b>`);
/** A button that opens the thing, or, while its name is being typed, only a box around the field. */
const box = (n: Node, look: Look, cls: string, inner: string): string => (look.renaming === n.id ? `<div class="${cls}">${inner}</div>` : `<button class="${cls}" ${attrs(n)}>${inner}</button>`);
const label = (n: Node, look: Look, where: boolean): string => `<span class="fn">${maker(n, look, 22)}<span>${named(n, look)}<em>${sub(n, look, where)}</em></span></span>`;
const picture = (n: Node, look: Look): string => preview(n, look.peeks.get(n.id));

export function tile(n: Node, look: Look, where = false): string {
  if (n.kind === "dbtable") return `<button class="sr" ${attrs(n)}><span class="gl">${TABLE}</span><span><b>${esc(n.name)}</b><em>Table</em></span></button>`;
  if (n.kind === "folder" || n.kind === "company" || n.kind === "drive") {
    const p = n.by ? look.who.get(n.by) : undefined;
    const colour = p?.agent && n.by ? (COLOURS[recipe(n.by).colour]?.body ?? "#9A9A9A") : "#9A9A9A";
    const pics = (look.inside.get(n.id) ?? []).slice(0, 2).map((c) => picture(c, look));
    return withMore(n, look, box(n, look, "fc fo", `${folderArt(colour, pics)}${label(n, look, where)}`));
  }
  return withMore(n, look, box(n, look, "fc", `${picture(n, look)}${label(n, look, where)}`));
}

export function row(n: Node, look: Look, where = false): string {
  const dir = n.kind === "folder" || n.kind === "company";
  const who = n.by ? look.who.get(n.by) : undefined;
  const mid = where ? esc(n.where ?? "") : who ? `${maker(n, look, 20)}${esc(who.name)}` : esc(n.from ?? "");
  return withMore(n, look, box(n, look, "fr1", `<span class="mi">${dir ? FOLDER : n.kind === "drive" || n.kind === "database" ? DRIVE : n.kind === "dbtable" ? TABLE : picture(n, look)}</span><span class="nm">${named(n, look)}</span><span class="wh">${mid}</span><span class="wn">${esc(caption(n, look.now))}</span>`));
}

export type SortKey = "name" | "by" | "when";

export function sorted(nodes: readonly Node[], key: SortKey, dir: 1 | -1, look: Look): Node[] {
  const rank = (n: Node): number => (n.kind === "file" || n.kind === "list" || n.kind === "page" ? 1 : 0);
  const by = (n: Node): string => (n.by ? (look.who.get(n.by)?.name ?? "") : "");
  return [...nodes].sort((a, b) => rank(a) - rank(b) || dir * (key === "name" ? a.name.localeCompare(b.name) : key === "by" ? by(a).localeCompare(by(b)) : (b.at ?? 0) - (a.at ?? 0)));
}

export function headRow(key: SortKey, dir: 1 | -1, where: boolean): string {
  const cell = (k: SortKey, text: string, cls: string): string =>
    `<button class="${cls}" data-a="sort" data-k="${k}"${key === k ? ' data-on="1"' : ""} aria-label="Sort by ${text.toLowerCase()}">${text}${key === k ? `<svg viewBox="0 0 10 10" width="9" height="9" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true" style="transform:rotate(${dir > 0 ? 0 : 180}deg)"><path d="M2 6.500L5 3.500l3 3"/></svg>` : ""}</button>`;
  return `<div class="fr1 hr">${cell("name", "Name", "nm")}${cell("by", where ? "Folder" : "Changed by", "wh")}${cell("when", "When", "wn")}</div>`;
}

export const views = (asRows: boolean): string =>
  `<button class="ib${asRows ? "" : " on"}" data-a="grid" title="Pictures" aria-label="Pictures" aria-pressed="${!asRows}">${GRID}</button><button class="ib${asRows ? " on" : ""}" data-a="rows" title="List" aria-label="List" aria-pressed="${asRows}">${ROWS}</button>`;

/** Under "Just changed" with nothing in it. Only where it is true: a read that failed is said above, not turned into "nothing". */
export const noneChanged = (missing: readonly string[]): string => (missing.includes("changed") ? "" : `<p class="ds7">Nothing has changed yet. What your agents make shows up here.</p>`);

export function drives(list: readonly Node[]): string {
  return `<div class="sg7">${list.map((n) => `<button class="sr" ${attrs(n)}><span class="gl">${DRIVE}</span><span><b>${esc(n.name)}</b><em${n.away ? ' class="am"' : ""}>${esc(n.away ? "No answer" : (n.from ?? ""))}</em></span></button>`).join("")}</div>`;
}
