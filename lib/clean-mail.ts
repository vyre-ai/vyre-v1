// What a held mail says, written out by Vyre itself. The mail is read once into plain words; the card shows those words, and the mail that goes out is written from them alone. What the
// reading left out is in neither, so nothing can go out that the person did not see, however the mail was built. Colours and pictures do not survive. Bold, italic, lists and links survive only in the
// exact form formattedOf writes, where every word shows. Pure: no node imports.
import { BLOCK, DROP, decodeEntities, mailTokens, safeHref } from "./mail-parse.ts";

/** Signs that turn text around or take no room. The joiners emoji and some scripts need are kept. */
const UNSEEN = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180E\u200B\u200E\u200F\u202A-\u202E\u2060-\u206F\u3164\uFEFF\uFFA0\uFFF9-\uFFFB\u{E0000}-\u{E007F}]/gu;
const seen = (s: string): string => s.replace(/\r\n?|\u2028|\u2029/g, "\n").replace(/\u2800/g, " ").replace(UNSEEN, "");
/** True when a person would see something: unseen signs, spaces and joiners are not words. */
export const hasWords = (s: string): boolean => seen(s).replace(/[\s\u200C\u200D\uFE0E\uFE0F]/g, "") !== "";

/** One line, without the signs nobody sees. */
export const oneLine = (s: string): string => seen(s).replace(/\n+/g, " ");

/** A formatted mail as words: paragraphs, lines, list items and table rows. A link whose words are not its address has the address after them. */
export function wordsOf(html: string): string {
  let out = "";
  let drop = 0;
  let cell = false;
  let link: { href: string; from: number } | null = null;
  const soft = (): void => {
    if (out && !out.endsWith("\n")) out += "\n";
    cell = false;
  };
  const add = (s: string): void => {
    if (cell && s.trim()) {
      if (out && !out.endsWith("\n")) out = `${out.endsWith(" ") ? out : `${out} `}| `;
      cell = false;
      s = s.trimStart();
    }
    out += s;
  };
  const closeLink = (): void => {
    if (!link) return;
    const { href, from } = link;
    link = null;
    const words = out.slice(from).trim();
    if (words === href || `mailto:${words}` === href) return;
    add(`${out === "" || /\s$/.test(out) ? "" : " "}(${href})`);
  };
  for (const t of mailTokens(html)) {
    if (t.kind === "comment") continue;
    // a form is read: its words are words like any other
    if (t.name !== "form" && DROP.has(t.name)) {
      if (t.kind === "open" && !t.self) drop++;
      else if (t.kind === "close") drop = Math.max(0, drop - 1);
      continue;
    }
    if (drop) continue;
    if (t.kind === "text") {
      const x = seen(decodeEntities(t.text.replace(/\s+/g, " ")));
      if (x.trim() || !out.endsWith("\n")) add(x);
    } else if (t.name === "a") {
      closeLink();
      const href = t.kind === "open" ? safeHref(t.attrs["href"] ?? "") : null;
      if (href) link = { href: oneLine(href), from: out.length };
    } else if (t.name === "img" && t.kind === "open") {
      const alt = oneLine(t.attrs["alt"] ?? "").trim();
      if (alt) add(`[picture: ${alt}]`);
    } else if (t.name === "br") out += "\n";
    else if (t.name === "li" && t.kind === "open") {
      soft();
      out += "- ";
    } else if (t.name === "td" || t.name === "th") cell = cell || t.kind === "close";
    else if (t.name === "p" && t.kind === "close") {
      soft();
      if (!out.endsWith("\n\n")) out += "\n";
    } else if (BLOCK.has(t.name)) soft();
  }
  closeLink();
  return out
    .replace(/(?<![ \t])[ \t]*\n[ \t]*/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

const esc = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** One line of the words with its web addresses made into links, each to exactly the address it shows. */
function linked(line: string): string {
  let out = "";
  let at = 0;
  for (const m of line.matchAll(/https?:\/\/[^\s<>"\x27]+/gi)) {
    let end = m[0].length;
    while (".,;:!?)]}".includes(m[0][end - 1] ?? " ")) end--;
    const url = esc(m[0].slice(0, end));
    out += `${esc(line.slice(at, m.index))}<a href="${url}">${url}</a>`;
    at = m.index + end;
  }
  return out + esc(line.slice(at));
}

/** The formatted copy, made from the words and nothing else. */
export const htmlOf = (words: string): string =>
  words === "" ? "" : words.split("\n\n").map((p) => `<p>${p.split("\n").map(linked).join("<br>")}</p>`).join("");

export type Tag = "p" | "ul" | "ol" | "li" | "strong" | "em" | "br" | "a";
/** A piece of formatted words: text, or one of the few things a person's edit may carry. */
export type Part = string | { tag: Tag; href?: string; of: Part[] };
type Box = Exclude<Part, string>;

const INLINE: Record<string, Tag> = { b: "strong", strong: "strong", i: "em", em: "em", a: "a" };
const isList = (b: Box | undefined): boolean => b?.tag === "ul" || b?.tag === "ol";
const worded = (p: Part): boolean => (typeof p === "string" ? hasWords(p) : p.of.some(worded));

/** Formatted words as a person typed or an agent wrote them, read into the short list: paragraphs, breaks, lists, bold, italic and links. Everything else keeps its words and loses its tags. */
export function partsOf(html: string): Part[] {
  const root: Part[] = [];
  const open: Box[] = [];
  let drop = 0;
  const top = (): Box | undefined => open[open.length - 1];
  const push = (tag: Tag, href?: string): void => {
    const box: Box = { tag, ...(href ? { href } : {}), of: [] };
    (top()?.of ?? root).push(box);
    open.push(box);
  };
  const popTo = (at: number): void => void (open.length = Math.max(0, at));
  const last = (test: (b: Box) => boolean): number => {
    for (let i = open.length - 1; i >= 0; i--) if (test(open[i]!)) return i;
    return -1;
  };
  const room = (): void => {
    if (!top()) push("p");
    else if (isList(top())) push("li");
  };
  for (const t of mailTokens(html)) {
    if (t.kind === "comment") continue;
    if (t.name !== "form" && DROP.has(t.name)) {
      if (t.kind === "open" && !t.self) drop++;
      else if (t.kind === "close") drop = Math.max(0, drop - 1);
      continue;
    }
    if (drop) continue;
    if (t.kind === "text") {
      const x = seen(decodeEntities(t.text)).replace(/\s+/g, " ");
      if (!x.trim() && (!top() || isList(top()))) continue;
      room();
      top()!.of.push(x);
      continue;
    }
    const inline = INLINE[t.name];
    const opens = t.kind === "open";
    if (inline) {
      if (inline === "a" || !opens) {
        const at = last((b) => b.tag === inline);
        if (at >= 0) popTo(at);
      }
      const href = inline === "a" && opens ? safeHref(t.attrs["href"] ?? "") : null;
      if (opens && (inline !== "a" || href)) {
        room();
        push(inline, href ? oneLine(href) : undefined);
      }
    } else if (t.name === "br") {
      if (top() && !isList(top())) top()!.of.push({ tag: "br", of: [] });
    } else if (t.name === "ul" || t.name === "ol") {
      if (opens) {
        const item = last((b) => b.tag === "li");
        popTo(item < 0 ? 0 : item + 1);
        push(t.name);
      } else popTo(last((b) => b.tag === t.name));
    } else if (t.name === "li") {
      const list = last(isList);
      if (opens) {
        popTo(list + 1);
        if (list < 0) push("ul");
        push("li");
      } else if (list >= 0) popTo(list + 1);
    } else if (BLOCK.has(t.name)) {
      const item = last((b) => b.tag === "li");
      if (item >= 0) {
        popTo(item + 1);
        if (opens && open[item]!.of.some(worded)) open[item]!.of.push({ tag: "br", of: [] });
      } else {
        popTo(0);
        if (opens) push("p");
      }
    }
  }
  return tidy(root);
}

/** Empty boxes go, and no space or break is left at the start or end of a paragraph or an item. */
function tidy(parts: Part[]): Part[] {
  const out: Part[] = [];
  for (const p of parts) {
    if (typeof p === "string" || p.tag === "br") out.push(p);
    else if (worded(p)) {
      const of = tidy(p.of);
      const block = p.tag === "p" || p.tag === "li";
      out.push({ ...p, of: block ? trim(trim(of, false), true) : of });
    } else if (p.tag !== "p" && p.tag !== "li") out.push(...p.of.filter((x) => typeof x === "string" || x.tag === "br"));
  }
  return out;
}

/** One pass along the words: runs of spaces become one, none stands beside a break, none leads (or, backwards, ends) the block. */
function trim(parts: Part[], backwards: boolean): Part[] {
  let gap = true;
  let started = false;
  const walk = (list: Part[]): Part[] => {
    const kept: Part[] = [];
    for (const p of backwards ? [...list].reverse() : list) {
      if (typeof p === "string") {
        let s = p;
        if (gap) s = backwards ? s.replace(/ +$/, "") : s.replace(/^ +/, "");
        if (!s) continue;
        gap = backwards ? s.startsWith(" ") : s.endsWith(" ");
        started = true;
        kept.push(s);
      } else if (p.tag === "br") {
        if (!started) continue;
        gap = true;
        kept.push(p);
      } else {
        const of = walk(p.of);
        if (of.length) kept.push({ ...p, of });
      }
    }
    return backwards ? kept.reverse() : kept;
  };
  return walk(parts);
}

const written = (p: Part): string => {
  if (typeof p === "string") return esc(p);
  if (p.tag === "br") return "<br>";
  return `<${p.tag}${p.tag === "a" ? ` href="${esc(p.href ?? "")}"` : ""}>${p.of.map(written).join("")}</${p.tag}>`;
};

/** The formatted words written out by Vyre from the short list. Writing the result again changes nothing, which is how a mail that may keep its formatting is told. */
export const formattedOf = (html: string): string => partsOf(html).map(written).join("");

const STR = (v: unknown): string => (typeof v === "string" ? v : "");
const people = (v: unknown): unknown =>
  Array.isArray(v)
    ? v.map((r: unknown) => (r && typeof r === "object" && typeof (r as { name?: unknown }).name === "string" ? { ...r, name: oneLine((r as { name: string }).name) } : r))
    : v;

/** A mail send with its words written out again, or the very same object when there is nothing to change. */
export function cleanCall(call: Record<string, unknown>): Record<string, unknown> {
  const next: Record<string, unknown> = { ...call };
  for (const list of ["to", "cc", "bcc"]) if (list in next) next[list] = people(next[list]);
  if (typeof next["subject"] === "string") next["subject"] = oneLine(next["subject"]);
  const text = STR(call["text"]);
  const html = STR(call["html"]);
  if (text !== "" || html !== "") {
    const words = (html && wordsOf(html)) || seen(text);
    next["text"] = words;
    // a send that names a draft must bring its own formatted copy, or the stored one goes out
    // formatting stays only when it is exactly what Vyre itself writes; anything else is written again from the words alone
    if (html !== "" || typeof call["draftId"] === "string") next["html"] = html !== "" && formattedOf(html) === html ? html : htmlOf(words);
  }
  return JSON.stringify(next) === JSON.stringify(call) ? call : next;
}
