// The one way v2 draws Markdown: documents, the small pictures in Files, and chat answers. The reading is the chat engine\x27s own parser (ui/src/stream/markdown.ts);
// this turns its blocks into the room\x27s virtual tree, so outside text is only ever a text node. The look is md.css.

import { createIncrementalMarkdown } from "../stream/markdown.ts";
import type { Block, Inline } from "../stream/markdown.ts";
import { esc, safeHref, stripBidi } from "./esc.ts";
import { h, materialize } from "./room/vnode.ts";
import type { VNode } from "./room/vnode.ts";

export interface MdOptions {
  /** Draws a code block itself (a diagram, say). Null leaves it as code. `closed` is false while its closing fence has not been written. */
  code?: (lang: string, text: string, closed: boolean) => VNode | null;
  /** The text is still being written: what is unfinished stays open. */
  streaming?: boolean;
}

type Kids = (VNode | string)[];

const OUT = { target: "_blank", rel: "noopener noreferrer nofollow" };
const link = (href: string, kids: Kids): VNode | Kids => {
  const safe = safeHref(href);
  return safe ? h("a", { attrs: { href: safe, ...OUT } }, kids) : kids;
};

function inline(list: readonly Inline[]): Kids {
  return list.flatMap((n): Kids => {
    switch (n.t) {
      case "text":
        return [stripBidi(n.v)];
      case "code":
        return [h("code", null, stripBidi(n.v))];
      case "math":
        return [h("code", null, stripBidi(n.v))];
      case "br":
        return [h("br", null)];
      case "strong":
        return [h("strong", null, inline(n.c))];
      case "em":
        return [h("em", null, inline(n.c))];
      case "del":
        return [h("del", null, inline(n.c))];
      case "html":
        return [h(n.tag, null, inline(n.c))];
      case "fnref":
        return [h("sup", null, stripBidi(n.id))];
      // an internal reference has no words of its own: nothing to show here
      case "link":
        return n.href.startsWith("https://ref.vyre.invalid/") ? [] : [link(n.href, inline(n.c))].flat();
    }
  });
}

const code = (lang: string, text: string): VNode => h("pre", lang ? { data: { lang } } : null, h("code", null, text));
const align = (a: string | undefined): { cls: string } | null =>
  a === "right" ? { cls: "r" } : a === "center" ? { cls: "c" } : null;

function block(b: Block, o: MdOptions): VNode {
  switch (b.kind) {
    case "p":
      return h("p", null, inline(b.inline));
    case "h":
      return h(`h${b.level}`, null, inline(b.inline));
    case "ul":
    case "ol":
      return h(
        b.kind,
        b.kind === "ol" && b.start !== 1 ? { attrs: { start: String(b.start) } } : null,
        b.items.map((item, i) => {
          const done = b.checks?.[i];
          if (done === undefined || done === null) return h("li", null, inline(item));
          return h(
            "li",
            { cls: done ? "task done" : "task" },
            h("span", {
              cls: "box",
              attrs: { role: "checkbox", "aria-checked": String(done), "aria-disabled": "true" },
            }),
            h("span", null, inline(item)),
          );
        }),
      );
    case "table":
      return h(
        "div",
        { cls: "tw" },
        h(
          "table",
          null,
          h(
            "thead",
            null,
            h(
              "tr",
              null,
              b.head.map((c, i) => h("th", align(b.align[i]), inline(c))),
            ),
          ),
          h(
            "tbody",
            null,
            b.rows.map((r) =>
              h(
                "tr",
                null,
                r.map((c, i) => h("td", align(b.align[i]), inline(c))),
              ),
            ),
          ),
        ),
      );
    case "quote":
      return h("blockquote", null, inline(b.inline));
    case "callout":
      return h("blockquote", { cls: "note" }, h("strong", null, stripBidi(b.title)), h("br", null), inline(b.inline));
    case "details":
      return h(
        "details",
        b.open ? { attrs: { open: "" } } : null,
        h("summary", null, inline(b.summary)),
        b.blocks.map((x) => block(x, o)),
      );
    case "img":
      return h("p", null, link(b.src, [stripBidi(b.alt) || "Picture"]));
    case "fn":
      return h("p", { cls: "fn" }, h("sup", null, stripBidi(b.id)), " ", inline(b.inline));
    case "hr":
      return h("hr", null);
    case "choices":
      return h(
        "ul",
        null,
        b.options.map((t) => h("li", null, stripBidi(t))),
      );
    case "math":
      return code("", b.text);
    case "mermaid":
      return o.code?.("mermaid", b.text, b.closed) ?? code("mermaid", b.text);
    case "chart":
      return o.code?.("chart", b.text, b.closed) ?? code("chart", b.text);
    case "code":
      return o.code?.(b.lang.toLowerCase(), b.text, b.closed) ?? code(b.lang.toLowerCase(), b.text);
  }
}

/** Whether a file's words are Markdown: what the product calls it, or its name. */
export const isMarkdown = (kind: string | undefined, name: string): boolean =>
  kind === "markdown" || kind === "document" || /\.(md|markdown)$/i.test(name);

export function mdNodes(text: string, o: MdOptions = {}): VNode[] {
  const md = createIncrementalMarkdown();
  // front matter (a SKILL.md header) is shown as the YAML it is
  md.append(text.replace(/^---\n([\s\S]*?)\n---\n/, "```yaml\n$1\n```\n\n"));
  if (!o.streaming) md.finish();
  return md.view().blocks.map((b) => block(b, o));
}

export const mdDom = (doc: Document, text: string, o: MdOptions = {}): Node[] =>
  mdNodes(text, o).map((n) => materialize(doc, n));

const EMPTY = new Set(["br", "hr"]);

/** The same tree as markup, for the screens that are drawn from strings. Every value is escaped; the tags and attribute names are the ones above. */
function html(n: VNode | string): string {
  if (typeof n === "string") return esc(n);
  const attrs = [
    ...(n.cls ? [["class", n.cls]] : []),
    ...Object.entries(n.attrs ?? {}),
    ...Object.entries(n.data ?? {}).map(([k, v]) => [`data-${k}`, v]),
  ]
    .map(([k, v]) => ` ${k}="${esc(v)}"`)
    .join("");
  return EMPTY.has(n.tag) ? `<${n.tag}${attrs}>` : `<${n.tag}${attrs}>${n.children.map(html).join("")}</${n.tag}>`;
}

export const mdHtml = (text: string, o: MdOptions = {}): string => mdNodes(text, o).map(html).join("");
