// How a page's scripts are made to run without the video-call feature (WebRTC), which no page policy switches off. The browser is told to run only scripts that are on a
// list (by fingerprint), and every script on the list starts by taking the feature away. A page inside the page inherits the list, so a script there does it too, and
// anything not on the list does not run at all. A mistake in finding the scripts therefore stops a script; it cannot open a way out.
import { createHash } from "node:crypto";

// Written with literals only: a `function Object(){}` of the page's own is in place before the first line of its script runs, so no name can be trusted here.
const STRIP = `{const g=({}).constructor.constructor("return this")();for(const k of ["RTCPeerConnection","webkitRTCPeerConnection","mozRTCPeerConnection","RTCDataChannel"])({}).constructor.defineProperty(g,k,{value:void 0,writable:!1,enumerable:!1,configurable:!1})}`;

// A handler written in the markup (onclick="...") cannot be on the list, so it is run from here, after the feature is gone.
const HANDLERS = `for(const t of ["click","dblclick","input","change","submit","keydown","keyup","pointerdown","pointerup","mouseover","mouseout"])addEventListener(t,(e)=>{for(let el=e.target;el instanceof Element;el=el.parentElement){const c=el.getAttribute("on"+t);if(c!==null&&typeof el["on"+t]!=="function"&&Function("event",c).call(el,e)===false)e.preventDefault();if(!e.bubbles||e.cancelBubble)break}});addEventListener("load",(e)=>{const c=document.body&&document.body.getAttribute("onload");if(c)Function("event",c).call(window,e)});`;

const FIRST = `${STRIP}\n${HANDLERS}`;
/** A comment (left as it is) or a script element: its attributes and its text. */
const SCRIPT = /<!--[\s\S]*?-->|<script(?=[\s/>])((?:[^>"']|"[^"]*"|'[^']*')*)>([\s\S]*?)(?=<\/script[\s/>])/gi;
const RUNS = /^(|module|(text|application)\/(x-)?(java|ecma)script)$/i;

const fingerprint = (script: string): string =>
  `'sha256-${createHash("sha256").update(script, "utf8").digest("base64")}'`;

/** The page with every script of its own prepared, one of ours in front, and the list the browser is to hold it to. */
export function prepareScripts(page: string): { page: string; allowed: string } {
  const allowed = new Set([fingerprint(FIRST)]);
  // the browser reads a page with these two changes made, and the fingerprint is taken of what it reads
  const read = page.replace(/\r\n?/g, "\n").replace(/\0/g, "�");
  const prepared = read.replace(SCRIPT, (whole: string, attributes?: string, body?: string) => {
    if (attributes === undefined || body === undefined) return whole;
    const type = /(?:^|[\s/])type\s*=\s*["']?([^"'\s>]*)/i.exec(attributes)?.[1] ?? "";
    if (/(?:^|[\s/])src\s*=/i.test(attributes) || !RUNS.test(type.trim())) return whole;
    const strict = /^\s*(["'])use strict\1/.test(body) ? '"use strict";' : "";
    const script = `${strict}${STRIP}\n${body}`;
    allowed.add(fingerprint(script));
    return `${whole.slice(0, whole.length - body.length)}${script}`;
  });
  return { page: `<script>${FIRST}</script>${prepared}`, allowed: [...allowed].join(" ") };
}
