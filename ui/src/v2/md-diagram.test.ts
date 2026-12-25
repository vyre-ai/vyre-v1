// A diagram in an answer is drawn, in a frame nothing can run in; until then, or when it can not be drawn, its source is shown.
import test from "node:test";
import assert from "node:assert/strict";
import { diagramCode, drawDiagram } from "./md-diagram.ts";
import { materialize, textOf } from "./room/vnode.ts";
import { DIAGRAM_CSP } from "../stream/diagram-frame.ts";

const SVG = '<svg viewBox="0 0 200 100"><text>A to B</text></svg>';
// Just enough of a page for materialize and the drawer: elements, attributes, children, text.
class El {
  attrs: Record<string, string> = {};
  style: Record<string, string> = {};
  children: (El | string)[] = [];
  tag: string;
  ownerDocument: unknown;
  constructor(tag: string, ownerDocument: unknown) {
    this.tag = tag;
    this.ownerDocument = ownerDocument;
  }
  setAttribute(k: string, v: string): void {
    this.attrs[k] = v;
  }
  getAttribute(k: string): string | null {
    return this.attrs[k] ?? null;
  }
  appendChild(c: El | string): void {
    this.children.push(c);
  }
  replaceChildren(...c: (El | string)[]): void {
    this.children = c;
  }
  find(tag: string): El | null {
    if (this.tag === tag) return this;
    for (const c of this.children) if (typeof c !== "string" && c.find(tag)) return c.find(tag);
    return null;
  }
  text(): string {
    return this.children.map((c) => (typeof c === "string" ? c : c.text())).join("");
  }
}
function page(): Document {
  const doc = {
    createElement: (tag: string) => new El(tag, doc),
    createTextNode: (t: string) => t,
    querySelector: () => null,
    defaultView: null,
  };
  return doc as unknown as Document;
}
const settle = () => new Promise((r) => setImmediate(r));
const host = (doc: Document, source: string) => {
  const n = diagramCode("mermaid", source, true);
  assert.ok(n);
  return { n, el: materialize(doc, n) as unknown as El & HTMLElement };
};

test("only a finished mermaid block is taken over", () => {
  assert.equal(diagramCode("js", "x", true), null);
  assert.equal(diagramCode("mermaid", "graph TD;", false), null);
  const n = diagramCode("mermaid", "graph TD; A-->B", true);
  assert.equal(n?.draw?.kind, "own");
  assert.equal(textOf(n!), "graph TD; A-->B");
});

test("the drawing replaces the source, in a frame that runs nothing and loads nothing", async () => {
  const doc = page();
  const { el } = host(doc, "graph TD; A-->B");
  drawDiagram(el, "graph TD; A-->B", async () => SVG);
  await settle();
  const frame = el.find("iframe");
  assert.ok(frame);
  assert.equal(frame.getAttribute("sandbox"), "");
  assert.ok(frame.getAttribute("srcdoc")!.includes(DIAGRAM_CSP));
  assert.ok(frame.getAttribute("srcdoc")!.includes("A to B"));
  assert.equal(el.find("pre"), null);
});

test("a second paint of the same diagram draws at once, with no flash of source", async () => {
  const doc = page();
  let asked = 0;
  const render = async () => (asked++, SVG);
  drawDiagram(host(doc, "graph LR; C-->D").el, "graph LR; C-->D", render);
  await settle();
  const { el } = host(doc, "graph LR; C-->D");
  drawDiagram(el, "graph LR; C-->D", render);
  assert.ok(el.find("iframe"));
  assert.equal(asked, 1);
});

test("a diagram that does not draw keeps its source", async () => {
  const doc = page();
  const { el } = host(doc, "graph ??");
  drawDiagram(el, "graph ??", async () => {
    throw new Error("parse");
  });
  await settle();
  assert.equal(el.find("iframe"), null);
  assert.equal(el.find("pre")!.text(), "graph ??");
});
