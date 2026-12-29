// The small picture of a file, and of a folder with its files peeking out. Names, text and addresses are outside text. The look is in preview.css.

import { esc, safeHref } from "../esc.ts";
import { isMarkdown, mdHtml } from "../md.ts";
import type { Node } from "./queries.ts";

/** What the product gave for one file: the start of a text file, or the address of a thumbnail. */
export interface Peek {
  text?: string;
  url?: string;
  /** when the file was last changed, as it was when this was read */
  at?: number;
}

const LINES = 6;
const LENGTH = 200;
const TOP = 24;
const cut = (s: string): string => Array.from(s).slice(0, LENGTH).join("");

function written(text: string): string | null {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l !== "");
  let title = "";
  while (!title && lines.length) title = lines.shift()!.replace(/^[#*\-\s]+/, "");
  if (!title) return null;
  const rest = lines.slice(0, LINES).map((l) => `<p>${esc(cut(l))}</p>`).join("");
  return `<div class="pg"><b>${esc(cut(title))}</b>${rest}</div>`;
}

// the top of a Markdown file, drawn. It sits on a button, so it holds no link and no heading of the page's own
function drawn(text: string): string | null {
  const top = Array.from(text.split(/\r?\n/).slice(0, TOP).join("\n")).slice(0, TOP * LENGTH).join("");
  const inside = mdHtml(top).replace(/<a [^>]*>/g, "<span>").replace(/<\/a>/g, "</span>").replace(/<(\/?)h[1-6]>/g, "<$1b>");
  return inside ? `<div class="pg md">${inside}</div>` : null;
}

const GRID = `<div class="sh">${'<span class="h"></span>'.repeat(3)}${"<span></span>".repeat(15)}</div>`;
const GREY = [96, 88, 92, 60, 90, 72].map((w) => `<i style="width:${w}%"></i>`).join("");

function shape(n: Node): string {
  if (n.kind === "list" || n.type === "spreadsheet") return GRID;
  if (n.type === "presentation") return `<div class="sl"><b>${esc(n.name)}</b></div>`;
  return `<div class="pg"><b>${esc(n.name)}</b>${GREY}</div>`;
}

export function preview(n: Node, peek: Peek | undefined): string {
  // a "blob:" address is the host's own, made from a picture it fetched with the person's sign-in
  const src = peek?.url ? (peek.url.startsWith("blob:") ? peek.url : safeHref(peek.url, ["/spaces"])) : null;
  const blank = peek?.text === "" ? `<div class="pg"><b>${esc(n.name)}</b></div>` : null;
  const inside = src !== null
    ? `<span class="im"><img alt="" loading="lazy" src="${esc(src)}"></span>`
    : blank ?? (peek?.text ? (isMarkdown(n.type, n.name) ? drawn(peek.text) : written(peek.text)) : null) ?? shape(n);
  return `<span class="pv">${inside}</span>`;
}

/** `pictures` come from preview(). The first is the front one; only two are shown. */
export function folderArt(colour: string, pictures: string[]): string {
  const fc = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(colour) ? colour : "#9A9A9A";
  const peeking = pictures.slice(0, 2).map((p, i) => `<span class="pk k${i + 1}">${p}</span>`).reverse().join("");
  return `<span class="fd" style="--fc:${fc}"><i class="bk"></i>${peeking}<i class="fr"></i></span>`;
}
