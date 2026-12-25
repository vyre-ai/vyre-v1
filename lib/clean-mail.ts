// What a held mail says, written out by Vyre itself. The mail is read once into plain words; the card shows those words, and the mail that goes out is written from them alone. What the
// reading left out is in neither, so nothing can go out that the person did not see, however the mail was built. Bold, colours and pictures do not survive. Pure: no node imports.
import { BLOCK, DROP, decodeEntities, mailTokens, safeHref } from "./mail-parse.ts";

/** Signs that turn text around or take no room. The joiners emoji and some scripts need are kept. */
const UNSEEN =
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180E\u200B\u200E\u200F\u202A-\u202E\u2060-\u206F\u3164\uFEFF\uFFA0\uFFF9-\uFFFB\u{E0000}-\u{E007F}]/gu;
const seen = (s: string): string =>
  s
    .replace(/\r\n?|\u2028|\u2029/g, "\n")
    .replace(/\u2800/g, " ")
    .replace(UNSEEN, "");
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

const esc = (s: string): string =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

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
const htmlOf = (words: string): string =>
  words === ""
    ? ""
    : words
        .split("\n\n")
        .map((p) => `<p>${p.split("\n").map(linked).join("<br>")}</p>`)
        .join("");

const STR = (v: unknown): string => (typeof v === "string" ? v : "");
const people = (v: unknown): unknown =>
  Array.isArray(v)
    ? v.map((r: unknown) =>
        r && typeof r === "object" && typeof (r as { name?: unknown }).name === "string"
          ? { ...r, name: oneLine((r as { name: string }).name) }
          : r,
      )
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
    if (html !== "" || typeof call["draftId"] === "string") next["html"] = htmlOf(words);
  }
  return JSON.stringify(next) === JSON.stringify(call) ? call : next;
}
