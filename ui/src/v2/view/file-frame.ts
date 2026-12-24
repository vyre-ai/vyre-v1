// The preview of an HTML file or a site: a sandboxed frame, the way the forms and sites places draw theirs. Never the page's own origin.
// A page in the frame cannot reach the network (a content security policy in its head), cannot navigate the frame (links open in a new tab), and runs no script
// unless the host passed the start token `allowscripts` after a person pressed for it. Whether a file has scripts is never taken from the file's data.
import type { FileScope } from "./file-types.ts";

/** The policy of the frame: nothing loads from the network; inline style and data pictures only (and inline script only when the person allowed it). */
export const frameCsp = (scripts: boolean): string => `default-src 'none'; style-src 'unsafe-inline'; ${scripts ? "script-src 'unsafe-inline'; " : ""}img-src data:`;

/** The page put in the frame: the base target first, then the policy, then the file's own text. */
export function frameDoc(body: string, scripts: boolean): string {
  return `<!doctype html><html><head><base target="_blank"><meta http-equiv="Content-Security-Policy" content="${frameCsp(scripts)}"></head><body>${body}</body></html>`;
}

/** An address a frame may load: https, no sign-in in the address, and not this computer or a private network. */
export function frameUrlOk(raw: string): boolean {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (u.protocol !== "https:" || u.username || u.password) return false;
  const h = u.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!h || h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal") || !h.includes(".") && !h.includes(":")) return false;
  if (h.includes(":")) return !(h === "::1" || h === "::" || h.startsWith("fc") || h.startsWith("fd") || h.startsWith("fe80") || h.startsWith("::ffff:"));
  const m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(h);
  if (m) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    return !(a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224);
  }
  return true;
}

export function bindFrame(k: FileScope): void {
  const host = k.root?.querySelector<HTMLElement>("[data-frame]");
  if (!host || !k.f?.html) return;
  const scripts = (k.ctx.start ?? []).includes("allowscripts");
  const fr = document.createElement("iframe");
  fr.setAttribute("sandbox", scripts ? "allow-scripts" : "");
  fr.setAttribute("referrerpolicy", "no-referrer");
  fr.setAttribute("title", k.f.name);
  fr.className = "hfx-fr";
  if (k.f.html.srcdoc !== undefined) fr.srcdoc = frameDoc(k.f.html.srcdoc, scripts);
  else if (k.f.html.url && frameUrlOk(k.f.html.url)) fr.src = k.f.html.url;
  else {
    const p = document.createElement("p");
    p.className = "hfx-none";
    p.textContent = "This page could not be shown.";
    host.replaceChildren(p);
    return;
  }
  host.replaceChildren(fr);
}
