// What an agent made is closed: it loads nothing and sends nothing outside (design part 24, "Close first"). Every answer the artifact host serves from an artifact leaves through here.
// A web page is put in a frame of its own inside a page of ours, with one line under it saying what it may do. The policy of our page does the work, and the framed page inherits it:
//   - nothing loads from any address; the page's own inline script, style and data pictures run
//   - frame-src 'none' belongs to the page AROUND the frame, so the framed page cannot send itself somewhere else (a policy cannot stop a page navigating itself, only its parent's can)
//   - no new tabs and no form posts. Saving a file the page made still works; a download from elsewhere is a navigation and is blocked like one
//   - only scripts Vyre has prepared run, so the video-call feature is gone wherever one runs (lib/page-scripts.ts)
// The page's text travels in the frame's srcdoc, so no second request (and no sign-in cookie for it) is needed.
// Anything else runs no script and has no link to press: a drawing is shown as a picture, other XML as text, and a type not known to be harmless is saved rather than opened.
import type http from "node:http";
import { prepareScripts } from "../../../lib/page-scripts.ts";

/** The sentence under every page. */
export const CLOSED_WORDS = "This page cannot show anything from a website.";

/** A second policy, and a script must pass both. The browser also takes a listed fingerprint on a script from another website, and asking for it carries data out; this one lets no address through. */
const NO_ADDRESS = "script-src 'unsafe-inline' 'unsafe-eval'; worker-src blob:";
const pagePolicy = (scripts: string): string =>
  `default-src 'none'; script-src ${scripts} 'unsafe-eval'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; worker-src blob:; frame-src 'none'; form-action 'none'; webrtc 'block'; sandbox allow-scripts allow-forms allow-downloads, ${NO_ADDRESS}`;
const FILE_POLICY = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; media-src data:; sandbox";
/** One type and nothing after a comma: of a list the browser may take another one than we judge. */
const ONE_TYPE = /^[ \t]*[\w.+-]+\/[\w.+-]+[ \t]*(;[^,]*)?$/;
const WEB_PAGE = /^\s*(text\/html|application\/xhtml\+xml)/i;
const DRAWING = /^\s*image\/svg\+xml/i;
const XML = /^\s*((text|application)\/xml|[\w.-]+\/[\w.+-]+\+xml)/i;
/** Types a browser shows with nothing in them to press. */
const HARMLESS =
  /^\s*(image\/(png|jpe?g|gif|webp|avif|bmp|x-icon|vnd\.microsoft\.icon)|audio\/|video\/|font\/|text\/(plain|css|csv|markdown|javascript)|application\/(json|javascript))/i;
const MAX_PAGE = 32 * 1024 * 1024;

const attr = (s: string): string => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
const text = (s: string): string => s.replace(/</g, "&lt;");

const picture = (svg: Buffer): string =>
  `<img alt="" style="max-width:100%" src="data:image/svg+xml;base64,${svg.toString("base64")}">`;

/** Our page around theirs. `about:srcdoc` as the base keeps a link to a place on the same page on that page. */
export const closedPage = (theirs: string): string => close(theirs).html;

function close(theirs: string): { html: string; policy: string } {
  const title = /<title[^>]*>([^<]{0,200})<\/title>/i.exec(theirs)?.[1]?.trim() ?? "";
  const lock = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>`;
  const ready = prepareScripts(theirs);
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="x-dns-prefetch-control" content="off"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${text(title)}</title><style>html{color-scheme:light dark}html,body{margin:0;height:100%}body{display:flex;flex-direction:column;font:12px/1.4 -apple-system,system-ui,sans-serif}iframe{flex:1;min-height:0;width:100%;border:0;background:#fff}footer{display:flex;gap:6px;align-items:center;justify-content:center;padding:5px 12px;color:GrayText;text-align:center}</style></head><body><iframe title="${attr(title || "Page")}" sandbox="allow-scripts allow-forms allow-downloads" srcdoc="${attr(`<base href="about:srcdoc">${ready.page}`)}"></iframe><footer>${lock}<span>${CLOSED_WORDS}</span></footer></body></html>`;
  return { html, policy: pagePolicy(ready.allowed) };
}

/** A redirect stays on this host. A browser drops tabs and line ends from an address before it reads it, so one that holds any is refused. */
const staysHere = (to: unknown): boolean => typeof to === "string" && /^\/(?!\/)[^\\\p{Cc}]*$/u.test(to);

/** Close whatever is written to `res` from now on: the headers the artifact's source sent cannot widen it, and a web page is framed. */
export function closeAnswers(res: http.ServerResponse, headOnly = false): void {
  const writeHead = res.writeHead.bind(res) as (
    status: number,
    headers: Record<string, unknown>,
  ) => http.ServerResponse;
  const write = res.write.bind(res) as (chunk: unknown) => boolean;
  const end = res.end.bind(res) as (chunk?: unknown) => http.ServerResponse;
  let held: {
    status: number;
    headers: Record<string, unknown>;
    chunks: Buffer[];
    size: number;
    drawing: boolean;
  } | null = null;
  res.writeHead = ((status: number, given: Record<string, unknown> = {}) => {
    const headers: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(given)) headers[k.toLowerCase()] = v;
    for (const k of ["link", "refresh", "content-security-policy", "content-security-policy-report-only"])
      delete headers[k];
    if ("location" in headers && !staysHere(headers["location"])) delete headers["location"];
    let type = String(headers["content-type"] ?? "");
    if (type && !ONE_TYPE.test(type)) type = headers["content-type"] = "application/octet-stream";
    const drawing = DRAWING.test(type);
    const page = drawing || WEB_PAGE.test(type);
    if (!page && XML.test(type)) type = headers["content-type"] = "text/plain; charset=utf-8";
    headers["content-security-policy"] = FILE_POLICY;
    // the policy does not stop a page from having the browser visit an address in advance or open a connection. This does, in Chrome; other browsers do not know it
    headers["connection-allowlist"] = "()";
    headers["x-content-type-options"] = "nosniff";
    headers["x-dns-prefetch-control"] = "off";
    headers["referrer-policy"] = "no-referrer";
    if (!page) {
      if (!HARMLESS.test(type) && (type || status === 200)) headers["content-disposition"] = "attachment";
      return writeHead(status, headers);
    }
    for (const k of ["content-length", "content-encoding", "content-range", "content-disposition"]) delete headers[k];
    held = { status, headers, chunks: [], size: 0, drawing };
    return res;
  }) as typeof res.writeHead;
  res.write = ((chunk: Uint8Array | string) => {
    if (!held) return write(chunk);
    held.size += chunk.length;
    if (held.size <= MAX_PAGE) held.chunks.push(Buffer.from(chunk));
    return true;
  }) as typeof res.write;
  res.end = ((chunk?: Uint8Array | string) => {
    if (!held) return end(chunk);
    if (chunk !== undefined && typeof chunk !== "function") res.write(chunk);
    const { status, headers, chunks, size, drawing } = held;
    held = null;
    if (size > MAX_PAGE) {
      writeHead(502, { "content-type": "text/plain; charset=utf-8", "content-security-policy": FILE_POLICY });
      return end("This page is too large to show.");
    }
    const theirs = Buffer.concat(chunks);
    const closed = close(drawing ? picture(theirs) : new TextDecoder().decode(theirs));
    const body = Buffer.from(closed.html, "utf8");
    headers["content-security-policy"] = closed.policy;
    headers["content-type"] = "text/html; charset=utf-8";
    if (!headOnly) headers["content-length"] = body.length;
    writeHead(status, headers);
    return end(headOnly ? undefined : body);
  }) as typeof res.end;
}
