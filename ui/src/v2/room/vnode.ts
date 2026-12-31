// A tiny virtual tree. The room builds trees, the tests read them, and only `materialize` touches a document.
// Text is always a text node, never markup: nothing from data can become HTML (surface rule 6).

import { safeHref, setAttr, stripBidi } from "../esc.ts";

export interface VNode {
  tag: string;
  svg?: boolean;
  cls?: string;
  attrs?: Record<string, string>;
  /** CSS custom properties only, values checked by `safeColor` */
  vars?: Record<string, string>;
  /** data-* attributes, strings only */
  data?: Record<string, string>;
  /** the action a press does, read by the room's one delegated listener */
  act?: string;
  /** an agent face or a stack of them (shared faces module), or a part that paints itself, drawn at mount; the children are what shows without it */
  draw?: Draw;
  children: (VNode | string)[];
}

export type Draw = { kind: "face"; id: string; size: number; state?: string; name?: string } | { kind: "stack"; ids: string[]; size: number; names?: string[] } | Own;
/** A part that paints itself once its element exists (a diagram in an answer): no screen has to know about it. */
export type Own = { kind: "own"; paint: (el: HTMLElement) => void };
export type Child = VNode | string | null | undefined | false;
export interface Props {
  cls?: string;
  attrs?: Record<string, string>;
  vars?: Record<string, string>;
  data?: Record<string, string>;
  act?: string;
  svg?: boolean;
  draw?: Draw;
}

export function h(tag: string, props: Props | null, ...kids: (Child | Child[])[]): VNode {
  const children: (VNode | string)[] = [];
  for (const k of kids.flat()) if (k !== null && k !== undefined && k !== false) children.push(k);
  const n: VNode = { tag, children };
  if (props) {
    if (props.cls) n.cls = props.cls;
    if (props.attrs) n.attrs = props.attrs;
    if (props.vars) n.vars = props.vars;
    if (props.data) n.data = props.data;
    if (props.act) n.act = props.act;
    if (props.svg) n.svg = true;
    if (props.draw) n.draw = props.draw;
  }
  return n;
}

/** Every text in a tree, in order. For tests. */
export function textOf(n: VNode | string): string {
  return typeof n === "string" ? n : n.children.map(textOf).join("");
}

export function walk(n: VNode | string, f: (v: VNode) => void): void {
  if (typeof n === "string") return;
  f(n);
  for (const c of n.children) walk(c, f);
}

export function findAll(n: VNode, pred: (v: VNode) => boolean): VNode[] {
  const out: VNode[] = [];
  walk(n, (v) => {
    if (pred(v)) out.push(v);
  });
  return out;
}

export const hasCls = (n: VNode, c: string): boolean => (n.cls ?? "").split(" ").includes(c);

/** #rgb or #rrggbb only. Anything else (url(), expression, a name) is refused. */
export function safeColor(c: string | undefined): string | null {
  return c && /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(c) ? c : null;
}

export type Seg = { t: "text"; v: string } | { t: "link"; v: string; href: string };

/** Splits outside text into text and safe links. The link's shown text is the address itself, as typed, with bidi controls removed. */
export function linkify(raw: string): Seg[] {
  const text = stripBidi(raw);
  const out: Seg[] = [];
  const re = /https?:\/\/[^\s<>"']+/gi;
  let last = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    let url = m[0];
    // trailing punctuation belongs to the sentence
    const trail = /[.,;:!?)\]]+$/.exec(url);
    if (trail) url = url.slice(0, url.length - trail[0].length);
    const href = safeHref(url);
    if (m.index > last) out.push({ t: "text", v: text.slice(last, m.index) });
    if (href) out.push({ t: "link", v: url, href });
    else out.push({ t: "text", v: url });
    last = m.index + url.length;
    re.lastIndex = last;
  }
  if (last < text.length) out.push({ t: "text", v: text.slice(last) });
  return out;
}

export function textWithLinks(text: string): (VNode | string)[] {
  return linkify(text).map((s) =>
    s.t === "text" ? s.v : h("a", { attrs: { href: s.href, target: "_blank", rel: "noopener noreferrer nofollow" } }, s.v),
  );
}

const SVG = "http://www.w3.org/2000/svg";
const NAME = /^[a-z][a-z0-9-]*$/i;
/** Attribute names the room's own code sets on SVG elements. They are literals in view.ts (never from data) and SVG names are case-sensitive, which the shared setAttr would lower-case. */
const SVG_ATTRS = new Set(["viewBox", "preserveAspectRatio", "fill", "stroke", "stroke-width", "stroke-linecap", "stroke-linejoin", "d", "points", "width", "height", "aria-hidden"]);

/** Builds real nodes. Only text nodes carry data; every attribute goes through the shared setAttr (ui/src/v2/esc.ts), which refuses on*, style, srcdoc, srcset and unsafe addresses. */
export function materialize(doc: Document, n: VNode | string, draw?: (el: HTMLElement, d: Exclude<Draw, Own>) => void): Node {
  if (typeof n === "string") return doc.createTextNode(n);
  const el = n.svg ? doc.createElementNS(SVG, n.tag) : doc.createElement(n.tag);
  if (n.cls) el.setAttribute("class", n.cls);
  for (const [k, v] of Object.entries(n.attrs ?? {})) {
    if (n.svg && SVG_ATTRS.has(k)) el.setAttribute(k, v);
    else setAttr(el, k, v);
  }
  for (const [k, v] of Object.entries(n.vars ?? {})) {
    // a colour, or a share of a whole for a bar (instruments.ts)
    const c = /^(100|[1-9]?\d)(\.\d)?%$/.test(v) ? v : safeColor(v);
    if (/^--[a-z][a-z0-9-]*$/.test(k) && c) (el as HTMLElement).style.setProperty(k, c);
  }
  for (const [k, v] of Object.entries(n.data ?? {})) if (NAME.test(k)) el.setAttribute("data-" + k, v);
  if (n.act) el.setAttribute("data-act", n.act);
  for (const c of n.children) el.appendChild(materialize(doc, c, draw));
  if (n.draw?.kind === "own") n.draw.paint(el as HTMLElement);
  else if (n.draw) draw?.(el as HTMLElement, n.draw);
  return el;
}

/** The rows outline of ../shape.ts, as a node. */
export const outline = (many: number): VNode =>
  h("div", { cls: "v2-shape rows", attrs: { role: "status", "aria-label": "Loading", "aria-busy": "true" } }, ...Array.from({ length: many }, () => h("i", null)));
