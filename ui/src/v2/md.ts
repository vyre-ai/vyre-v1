// The one way v2 draws Markdown: documents, the small pictures in Files, and chat answers. The reading is the chat engine\x27s own parser (ui/src/stream/markdown.ts);
// this turns its blocks into the room\x27s virtual tree, so outside text is only ever a text node. The look is md.css.

import { highlight } from "../stream/highlight.ts";
import { createIncrementalMarkdown } from "../stream/markdown.ts";
import type { Block, Inline } from "../stream/markdown.ts";
import { MOST_PRESSED, canPress, bare, plainChoice } from "../../../lib/choices.ts";
import { esc, safeHref, stripBidi } from "./esc.ts";
import { withEmoji } from "./room/emoji.ts";
import { h, materialize } from "./room/vnode.ts";
import type { VNode } from "./room/vnode.ts";

export interface MdOptions {
  /** Draws a code block itself (a diagram, say). Null leaves it as code. `closed` is false while its closing fence has not been written. */
  code?: (lang: string, text: string, closed: boolean) => VNode | null;
  /** Code blocks get a Copy button (act "copy-code"); only a screen that answers it asks for one. */
  copy?: boolean;
  /** What `[[Name]]` or an agent or person id is called here. Null when this screen does not know it: a name then shows as written, an id stays. */
  name?: (target: string) => VNode | string | null;
  /** A name of a thing that has a window is pressable (act "open-ref", data id and title); only a screen that answers it asks for this. */
  open?: boolean;
  /** The options an agent offers are buttons (act "pick-option", data text): a press sends those words. Only a screen that answers it asks for this. */
  choose?: boolean;
  /** Each emoji is a part of its own, a little larger and with a movement (room/emoji.ts): a chat asks for this, a document does not. */
  emoji?: boolean;
  /** The text is still being written: what is unfinished stays open. */
  streaming?: boolean;
}

type Kids = (VNode | string)[];

const OUT = { target: "_blank", rel: "noopener noreferrer nofollow" };
const link = (href: string, kids: Kids): VNode | Kids => {
  const safe = safeHref(href);
  return safe ? h("a", { attrs: { href: safe, ...OUT } }, kids) : kids;
};

const REF = /\[\[([^\][|\n]{1,200})(?:\|([^\][\n]{0,200}))?\]\]|\b(?:agt|usr)_[A-Za-z0-9]+\b/g;

/** An id as the server makes them: a short kind, a bar under it, a long tail. Never something a person wants to read. */
const ID = /^[a-z]{2,8}_[A-Za-z0-9-]{6,}$/;
const OPENS_AS: Record<string, string> = { tsk: "task", prj: "project", fil: "file", thr: "chat", gol: "goal", agt: "agent", sit: "file" };
/** The kind of window an id opens, or null when nothing here opens it. */
export const opensAs = (id: string): string | null => (ID.test(id) ? (OPENS_AS[id.slice(0, id.indexOf("_"))] ?? null) : null);

/** `[[Name|id]]` (what agents write) and `[[id|words]]`: the words a person reads, and the id behind them. Null when neither side is an id. */
function named(a: string, b: string): { name: string; id: string } | null {
  if (ID.test(b)) return { name: a, id: b };
  return ID.test(a) && b ? { name: b, id: a } : null;
}

function words(text: string, o: MdOptions): Kids {
  const out: Kids = [];
  let last = 0;
  for (const m of text.matchAll(REF)) {
    const [all, target, label] = m;
    const ref = target === undefined ? null : named(target.trim(), label?.trim() ?? "");
    if (ref) {
      if (m.index > last) out.push(text.slice(last, m.index));
      const face = o.name?.(ref.id) ?? null;
      out.push(face ?? (o.open && opensAs(ref.id) ? h("button", { cls: "mlink", act: "open-ref", data: { id: ref.id, title: ref.name }, attrs: { type: "button" } }, ref.name) : ref.name));
      last = m.index + all.length;
      continue;
    }
    const shown = o.name?.(target?.trim() ?? all) ?? null;
    if (target === undefined && shown === null) continue;
    if (m.index > last) out.push(text.slice(last, m.index));
    // words written for the link win over what it is called
    out.push(label || (shown ?? (target as string)));
    last = m.index + all.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return o.emoji ? out.flatMap((part) => (typeof part === "string" ? withEmoji(part) : [part])) : out;
}

function inline(list: readonly Inline[], o: MdOptions): Kids {
  return list.flatMap((n): Kids => {
    switch (n.t) {
      case "text": return words(stripBidi(n.v), o);
      case "code": return [h("code", null, stripBidi(n.v))];
      case "math": return [h("code", null, stripBidi(n.v))];
      case "br": return [h("br", null)];
      case "strong": return [h("strong", null, inline(n.c, o))];
      case "em": return [h("em", null, inline(n.c, o))];
      case "del": return [h("del", null, inline(n.c, o))];
      case "html": return [h(n.tag, null, inline(n.c, o))];
      case "fnref": return [h("sup", null, stripBidi(n.id))];
      // an internal reference has no words of its own: nothing to show here
      case "link": return n.href.startsWith("https://ref.vyre.invalid/") ? [] : [link(n.href, inline(n.c, o))].flat();
    }
  });
}

const PLAIN = new Set(["plain", "fn", "op"]);
function code(lang: string, text: string, o: MdOptions): VNode {
  const pre = h("pre", lang ? { data: { lang } } : null, h("code", null, (o.streaming ? [{ k: "plain", v: text }] : highlight(lang, text)).map((t) => (PLAIN.has(t.k) ? t.v : h("span", { cls: "tk-" + t.k }, t.v)))));
  return o.copy ? h("div", { cls: "cb" }, pre, h("button", { cls: "cb-copy", act: "copy-code", attrs: { type: "button" } }, "Copy")) : pre;
}
/** How many characters a run of text shows: the phone gives a long table cell a width to wrap at. */
const chars = (list: readonly Inline[]): number => list.reduce((n, x) => n + ("c" in x ? chars(x.c) : "v" in x ? x.v.length : 0), 0);
const align = (a: string | undefined): { cls: string } | null => (a === "right" ? { cls: "r" } : a === "center" ? { cls: "c" } : null);

function block(b: Block, o: MdOptions): VNode {
  switch (b.kind) {
    case "p": return h("p", null, inline(b.inline, o));
    case "h": return h(`h${b.level}`, null, inline(b.inline, o));
    case "ul":
    case "ol":
      return h(b.kind, b.kind === "ol" && b.start !== 1 ? { attrs: { start: String(b.start) } } : null, b.items.map((item, i) => {
        const done = b.checks?.[i];
        if (done === undefined || done === null) return h("li", null, inline(item, o));
        return h("li", { cls: done ? "task done" : "task" }, h("span", { cls: "box", attrs: { role: "checkbox", "aria-checked": String(done), "aria-disabled": "true" } }), h("span", null, inline(item, o)));
      }));
    case "table":
      return h("div", { cls: "tw" }, h("table", null,
        h("thead", null, h("tr", null, b.head.map((c, i) => h("th", align(b.align[i]), inline(c, o))))),
        h("tbody", null, b.rows.map((r) => h("tr", null, r.map((c, i) => h("td", align(b.align[i]), chars(c) > 32 ? h("div", { cls: "long" }, inline(c, o)) : inline(c, o))))))));
    case "quote": return h("blockquote", null, inline(b.inline, o));
    // not "note": the chat has a one-line row of that name, and a box wearing it was squeezed into that row
    case "callout": return h("blockquote", { cls: "callout" }, h("strong", null, stripBidi(b.title)), h("br", null), inline(b.inline, o));
    case "details": return h("details", b.open ? { attrs: { open: "" } } : null, h("summary", null, inline(b.summary, o)), b.blocks.map((x) => block(x, o)));
    case "img": return h("p", null, link(b.src, [stripBidi(b.alt) || "Picture"]));
    case "fn": return h("p", { cls: "fn" }, h("sup", null, stripBidi(b.id)), " ", inline(b.inline, o));
    case "hr": return h("hr", null);
    case "choices": {
      const shown = b.options.map(plainChoice);
      const differ = new Set(shown.map(bare)).size === shown.length; // two people of one name read the same, and a press could mean either
      if (o.choose && b.options.length <= MOST_PRESSED && b.options.every(canPress) && differ)
        return h("div", { cls: "nxts", attrs: { role: "group", "aria-label": "Options" } }, shown.map((t) => h("button", { cls: "nxt", act: "pick-option", data: { text: t }, attrs: { type: "button" } }, t)));
      return h("ul", null, shown.map((t) => h("li", null, t)));
    }
    case "math": return code("", b.text, o);
    case "mermaid": return o.code?.("mermaid", b.text, b.closed) ?? code("mermaid", b.text, o);
    case "chart": return o.code?.("chart", b.text, b.closed) ?? code("chart", b.text, o);
    case "code": return o.code?.(b.lang.toLowerCase(), b.text, b.closed) ?? code(b.lang.toLowerCase(), b.text, o);
  }
}

/** Whether a file's words are Markdown: what the product calls it, or its name. */
export const isMarkdown = (kind: string | undefined, name: string): boolean => kind === "markdown" || kind === "document" || /\.(md|markdown)$/i.test(name);

export function mdNodes(text: string, o: MdOptions = {}): VNode[] {
  const md = createIncrementalMarkdown();
  // front matter (a SKILL.md header) is shown as the YAML it is
  md.append(text.replace(/^---\n([\s\S]*?)\n---\n/, "```yaml\n$1\n```\n\n"));
  if (!o.streaming) md.finish();
  return md.view().blocks.map((b) => block(b, o));
}

export const mdDom = (doc: Document, text: string, o: MdOptions = {}): Node[] => mdNodes(text, o).map((n) => materialize(doc, n));

const EMPTY = new Set(["br", "hr"]);

/** The same tree as markup, for the screens that are drawn from strings. Every value is escaped; the tags and attribute names are the ones above. */
function html(n: VNode | string): string {
  if (typeof n === "string") return esc(n);
  const attrs = [
    ...(n.cls ? [["class", n.cls]] : []),
    ...Object.entries(n.attrs ?? {}),
    ...(n.act ? [["data-act", n.act]] : []),
    ...Object.entries(n.data ?? {}).map(([k, v]) => [`data-${k}`, v]),
  ].map(([k, v]) => ` ${k}="${esc(v)}"`).join("");
  return EMPTY.has(n.tag) ? `<${n.tag}${attrs}>` : `<${n.tag}${attrs}>${n.children.map(html).join("")}</${n.tag}>`;
}

export const mdHtml = (text: string, o: MdOptions = {}): string => mdNodes(text, o).map(html).join("");
/** Plain words as markup, each emoji a part of its own. */
export const emojiHtml = (text: string): string => withEmoji(text).map(html).join("");
