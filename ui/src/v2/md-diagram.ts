// A diagram inside a written answer (md.ts). The source is in the tree from the start; the room's paint swaps it for the drawing.
// The drawing sits in a frame that runs no script and loads nothing, because the words in it come from an agent.

import { aspectOf, diagramDoc } from "../stream/diagram-frame.ts";
import { renderDiagram } from "../stream/loaders.ts";
import type { DiagramRender } from "../stream/loaders.ts";
import { h } from "./room/vnode.ts";
import type { VNode } from "./room/vnode.ts";

/** md.ts's `code` hook: takes a finished mermaid block, leaves everything else as code. */
export function diagramCode(lang: string, text: string, closed: boolean): VNode | null {
  if (lang !== "mermaid" || !closed) return null;
  return h(
    "div",
    { cls: "md-diagram", draw: { kind: "own", paint: (el) => drawDiagram(el, text) } },
    h("pre", { data: { lang } }, h("code", null, text)),
  );
}

// Screens repaint by replacing their nodes: a drawing already made goes in at once, so it does not blink back to its source.
const made = new Map<string, string>();

function show(el: HTMLElement, svg: string, dark: boolean): void {
  const frame = el.ownerDocument.createElement("iframe");
  frame.setAttribute("sandbox", "");
  frame.setAttribute("title", "Diagram");
  frame.setAttribute("srcdoc", diagramDoc(svg, dark));
  frame.style.aspectRatio = String(aspectOf(svg));
  el.replaceChildren(frame);
}

/** The colours come from the surface's own tokens; the element is often not in the page yet, so they are read from its host. */
function theme(doc: Document): Parameters<DiagramRender>[1] {
  const host = doc.querySelector(".v2");
  const style = host ? doc.defaultView?.getComputedStyle(host) : undefined;
  const of = (name: string, fallback: string): string => style?.getPropertyValue(name).trim() || fallback;
  const dark = host?.getAttribute("data-theme") === "dark";
  return {
    dark,
    ink: of("--ink", dark ? "#ececec" : "#0d0d0d"),
    sunk: of("--field", dark ? "#262626" : "#f2f2f2"),
    line: of("--ink4", dark ? "#6b6b6b" : "#a3a3a3"),
    accent: of("--ink", dark ? "#ececec" : "#0d0d0d"),
    win: of("--main", dark ? "#212121" : "#ffffff"),
  };
}

export function drawDiagram(el: HTMLElement, source: string, render: DiagramRender = renderDiagram): void {
  const colours = theme(el.ownerDocument);
  const key = `${colours.dark ? "d" : "l"}:${source}`;
  const had = made.get(key);
  if (had !== undefined) return show(el, had, colours.dark);
  render(source, colours).then(
    (svg) => {
      made.set(key, svg);
      show(el, svg, colours.dark);
    },
    () => undefined, // it does not draw: the source stays, which says what was meant
  );
}
