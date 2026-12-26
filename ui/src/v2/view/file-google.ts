// A Google Doc or Sheet on the file page: read from its export, and typed into at Google when Drive lets the person. The export is never saved back over the file:
// a line of a Doc goes through mounts.doc_replace_text and a cell of a Sheet through mounts.sheet_write. The page says it changed only after Google has it.
import { docsMarkdown, parseCsv } from "../files/google-text.ts";
import { googleAppOf, type GoogleApp } from "../files/google-kind.ts";
import { mdHtml } from "../md.ts";
import { esc, safeHref } from "../esc.ts";
import { DataError } from "../provider/types.ts";
import type { SurfaceCtx } from "../surface.ts";
import { closestEl } from "./dom.ts";
import type { FileScope } from "./file-types.ts";
import type { GoogleLine, ViewFile } from "./types.ts";

export const APP_NAME: Readonly<Record<GoogleApp, string>> = { gdocs: "Google Docs", gsheets: "Google Sheets", gslides: "Google Slides", gdrawings: "Google Drawings", gforms: "Google Forms" };

/** A, B, ... Z, AA: the letters a sheet calls its columns. */
export const colName = (i: number): string => (i < 26 ? "" : colName(Math.floor(i / 26) - 1)) + String.fromCharCode(65 + (i % 26));

/** A Doc line by line: what kind each is, and whether it is plain words. Only plain words can be found again in the Doc and changed there. */
export function googleLines(md: string): GoogleLine[] {
  return md
    .split("\n")
    .filter((l) => l.trim() !== "")
    .map((l): GoogleLine => {
      const h = /^(#{1,6})\s+(.*)$/.exec(l.trim());
      const li = /^\s*([-*+]|\d+[.)])\s+(.*)$/.exec(l);
      const tag = h ? (h[1]!.length === 1 ? "h1" : "h2") : li ? "li" : "p";
      const text = (h ? h[2]! : li ? li[2]! : l).trim();
      const line: GoogleLine = { tag, text, plain: !/[*_`[\]]|^>|^!|^<|^\|/.test(text) };
      if (li) line.mark = /\d/.test(li[1]!) ? li[1]! : "\u2022";
      return line;
    });
}

interface Read {
  file: { name: string; kind: string; mime?: string };
  text?: string;
  snapshot?: { editVia?: string };
  connected?: { viewOnly?: boolean };
}

/** Puts a Google file\x27s content on the page. A Form, a Drawing, Slides, or a file Google gave nothing for is left as it was. */
export function fillGoogle(out: ViewFile, vd: Read): void {
  const app = googleAppOf(vd.file);
  const text = vd.text ?? "";
  // Slides too: the words read from their drawn export come out as nonsense
  if (!app || app === "gforms" || app === "gdrawings" || app === "gslides" || !text.trim()) return;
  const edit = vd.snapshot?.editVia === "provider_api" && vd.connected?.viewOnly !== true;
  out.google = { app, edit };
  if (app === "gsheets") {
    const { cols, rows } = parseCsv(text);
    const wide = rows.reduce((n, r) => Math.max(n, r.length), cols.length);
    const full = (r: readonly string[]): string[] => Array.from({ length: wide }, (_, i) => r[i] ?? "");
    out.kind = "sheet";
    out.sheet = { real: true, tabs: [{ name: "Sheet", head: full(cols), rows: rows.map((r) => full(r).map((v) => ({ v, f: "" }))) }] };
    return;
  }
  out.kind = "doc";
  out.md = docsMarkdown(text);
  out.google.lines = googleLines(out.md);
}

/** The one quiet line under the head: what it is, what typing does, and the way to Google. */
export function googleLead(f: ViewFile): string {
  const g = f.google;
  if (!g) return "";
  const what =
    g.app === "gsheets"
        ? g.edit ? "First sheet. Typing replaces a cell, formulas too." : "First sheet."
        : g.edit ? "What you type here changes the Doc in Google Docs." : "You can read it here.";
  const link = g.link ? safeHref(g.link.url) : null;
  return `${what}${link ? ` <a class="w" href="${esc(link)}" target="_blank" rel="noopener">Open in ${esc(APP_NAME[g.app])}</a>` : ""}`;
}

const typed = (edit: boolean, attrs: string, label: string, text: string): string =>
  edit ? `<span class="ged" contenteditable="plaintext-only" role="textbox" aria-label="${label}" spellcheck="false" ${attrs}>${esc(text)}</span>` : esc(text);

/** A Doc\x27s lines. A line with links or bold is drawn as it reads and is changed in Google Docs. */
export function docHtml(lines: readonly GoogleLine[], edit: boolean): string {
  return `<div class="doc md gd">${lines
    .map((l, i) => {
      const inner = l.plain ? typed(edit, `data-gl="${i}"`, `Line ${i + 1}`, l.text) : `<span class="gfx"${edit ? ` data-gf="${i}"` : ""}>${mdHtml(l.text).replace(/^<p[^>]*>|<\/p>\s*$/g, "")}</span>`;
      const tag = l.tag === "li" ? "p" : l.tag;
      return `<${tag}${l.tag === "li" ? ` class="li"` : ""}>${l.mark ? `<span class="grey">${esc(l.mark)} </span>` : ""}${inner}</${tag}>`;
    })
    .join("")}</div>`;
}

/** Text this long is cut to one line in a cell, and a press opens it where it is. */
const LONG = 40;
const read = (v: string): string =>
  v.length > LONG || v.includes("\n") ? `<span class="cv" role="button" tabindex="0" aria-expanded="false" data-a="whole">${esc(v)}</span>` : `<span class="cv">${esc(v)}</span>`;

/** A sheet as it is held (by Google, or read from a CSV or Excel file): the first row is row 1, and nothing is said about how a value was made. */
export function gridHtml(f: ViewFile): string {
  const tb = f.sheet?.tabs[0];
  if (!tb) return "";
  const edit = f.google?.edit === true;
  const cell = (r: number, c: number, v: string): string => (edit ? typed(edit, `data-gr="${r}" data-gc="${c}"`, `${colName(c)}${r}`, v) : read(v));
  const letters = tb.head.map((_, i) => `<th class="lt">${colName(i)}</th>`).join("");
  const head = tb.head.map((h, i) => `<th class="hd">${cell(1, i, h)}</th>`).join("");
  const rows = tb.rows.map((r, ri) => `<tr><th class="rn tn">${ri + 2}</th>${r.map((c, ci) => `<td>${cell(ri + 2, ci, c.v)}</td>`).join("")}</tr>`).join("");
  return `<div class="sheet"><div class="gw"><table class="sh"><thead><tr><th class="rn"></th>${letters}</tr><tr class="hr"><th class="rn tn">1</th>${head}</tr></thead><tbody>${rows}</tbody></table></div></div>`;
}

const flat = (s: string): string => s.replace(/\s*\n\s*/g, " ");

/** Typing that is left (or ends with Enter) is sent to Google. A refusal keeps what was typed on the page and says why. */
/** A cell that is about to show all of its words keeps the width it has as one line, so its column neither grows nor collapses. */
export function holdWidth(box: HTMLElement): void {
  box.style.whiteSpace = "nowrap";
  const long = box.scrollWidth > box.clientWidth || (box.textContent ?? "").includes("\n");
  const width = box.getBoundingClientRect().width;
  box.style.whiteSpace = "";
  if (long) box.style.width = `${width}px`;
}

export function bindGoogle(el: HTMLElement, ctx: () => SurfaceCtx, k: FileScope, signal: AbortSignal): void {
  const sent = new Map<string, string>();
  const say = (words: string): void => {
    if (k.s) k.s.note = words;
    const at = el.querySelector(".cmp .cc");
    if (at) at.innerHTML = words ? `<p class="nt grey sm rise" role="status">${esc(words)}</p>` : "";
  };
  const send = async (f: ViewFile, box: HTMLElement): Promise<void> => {
    const line = box.dataset["gl"] !== undefined ? f.google?.lines?.[Number(box.dataset["gl"])] : undefined;
    const r = Number(box.dataset["gr"]);
    const c = Number(box.dataset["gc"]);
    const cell = line ? undefined : r === 1 ? undefined : f.sheet?.tabs[0]?.rows[r - 2]?.[c];
    const head = !line && r === 1 ? f.sheet?.tabs[0]?.head : undefined;
    const old = line ? line.text : cell ? cell.v : head?.[c];
    if (old === undefined) return;
    // looked at and left: a cell with more than one line is not rewritten as one line
    if ((box.textContent ?? "") === old.replace(/\r\n?/g, "\n")) return;
    const next = line ? flat(box.textContent ?? "").trim() : flat(box.textContent ?? "");
    const at = line ? `l${box.dataset["gl"]}` : `${r}.${c}`;
    if (next === old || sent.get(at) === next) return;
    // the Doc is changed by finding the old words, so words that stand there twice would both change
    if (line && (f.md ?? "").split(old).length > 2) {
      box.textContent = old;
      return say("These words are in the Doc more than once. Change them in Google Docs.");
    }
    sent.set(at, next);
    try {
      const out = (await ctx().data.act(line ? "file.gline" : "file.gcell", line ? { file: f.id, find: old, replace: next, key: crypto.randomUUID() } : { file: f.id, range: `${colName(c)}${r}`, value: next, key: crypto.randomUUID() })) as { replaced?: number } | null;
      if (line && out?.replaced === 0) return say("That line is different in Google Docs now. What you typed is still here; reload to see the Doc.");
      if (line) {
        f.md = (f.md ?? "").replace(old, () => next);
        line.text = next;
      } else if (cell) cell.v = next;
      else if (head) head[c] = next;
      say(`Changed in ${APP_NAME[f.google!.app]}.`);
    } catch (e) {
      sent.delete(at);
      say(`Not changed in Google. ${e instanceof DataError ? e.sentence : "Try again."}`);
    }
  };
  el.addEventListener(
    "focusin",
    (e) => {
      const box = closestEl(e.target, ".sh .ged");
      if (box) holdWidth(box);
    },
    { signal },
  );
  el.addEventListener(
    "focusout",
    (e) => {
      const box = closestEl(e.target, ".ged");
      if (!box) return;
      box.style.width = "";
      if (k.f?.google?.edit) void send(k.f, box);
    },
    { signal },
  );
  el.addEventListener(
    "keydown",
    (e) => {
      const box = closestEl(e.target, ".ged");
      if (!box) return;
      e.stopPropagation();
      if (e.key === "Enter") {
        e.preventDefault();
        box.blur();
      }
    },
    { signal, capture: true },
  );
  el.addEventListener(
    "click",
    (e) => {
      if (closestEl(e.target, "[data-gf]")) say("This line has links or formatting. Change it in Google Docs.");
    },
    { signal },
  );
}
