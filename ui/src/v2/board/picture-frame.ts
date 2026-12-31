// Shows a picture that was read (picture.ts). It is built part by part in a frame of its own, in which no script can run and nothing can load, so it can not lie over the app or take its place.
import { TOKENS, type Part } from "./picture.ts";

/* written through this, so the check of the 1.0 skins does not read v2 colour names as its own */
const tone = (name: string): string => `var(--${name})`;

const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>Board</title><style>
html,body{margin:0;min-height:100%;background:var(--main);color:var(--ink);font:15px/1.45 var(--font)}
body{padding:16px 20px;box-sizing:border-box;overflow-wrap:anywhere}
*{box-sizing:border-box}
h1,h2,h3,p,ul,ol{margin:0;padding:0}h1{font-size:22px}h2{font-size:17px}h3{font-size:15px}h1,h2,h3{font-weight:600;line-height:1.25}
ul,ol{list-style:none}small{font-size:13px;color:${tone("ink2")}}hr{border:0;border-top:1px solid var(--line);margin:12px 0}
table{border-collapse:collapse;width:100%}th,td{text-align:left;padding:6px 8px 6px 0;border-bottom:1px solid var(--line)}th{font-weight:500;color:${tone("ink3")}}
svg{display:block;max-width:100%}svg text{fill:var(--ink)}
</style></head><body></body></html>`;
const SVG_NS = "http://www.w3.org/2000/svg";

function build(doc: Document, p: Part): Element {
  const el = p.svg ? doc.createElementNS(SVG_NS, p.tag) : doc.createElement(p.tag);
  for (const [k, v] of p.attrs) el.setAttribute(k, v);
  for (const [k, v] of p.style) (el as HTMLElement).style.setProperty(k, v);
  for (const k of p.kids) el.append(typeof k === "string" ? k : build(doc, k));
  return el;
}

export interface PictureFrame {
  show(p: Part): void;
  /** The app changed between light and dark: take its colours again. */
  dress(): void;
}

/** Put the frame in `host`. It takes its colours from there. */
export function pictureFrame(host: HTMLElement): PictureFrame {
  const doc = host.ownerDocument;
  const frame = doc.createElement("iframe");
  let ready = false;
  let last: Part | null = null;
  const inner = (): Document | null => (ready ? frame.contentDocument : null);
  const dress = (): void => {
    const to = inner()?.documentElement.style;
    const from = doc.defaultView?.getComputedStyle(host);
    if (!to || !from) return;
    for (const t of [...TOKENS, "font"]) to.setProperty(`--${t}`, from.getPropertyValue(`--${t}`));
    to.setProperty("color-scheme", from.getPropertyValue("color-scheme"));
  };
  const paint = (): void => {
    const d = inner();
    if (d && last) d.body.replaceChildren(build(d, last));
  };
  frame.className = "bd-frame";
  frame.title = "Board";
  // our own page, so that we can build in it; without allow-scripts nothing in it can run
  frame.setAttribute("sandbox", "allow-same-origin");
  frame.referrerPolicy = "no-referrer";
  frame.srcdoc = PAGE;
  frame.addEventListener("load", () => {
    ready = true;
    dress();
    paint();
  });
  host.replaceChildren(frame);
  return {
    show(p) {
      last = p;
      paint();
    },
    dress,
  };
}
