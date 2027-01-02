// Puts a file into a web page's upload box (the chrome_upload tool). The bytes come from the Space (a Vyre file the agent may read); no path on any computer is ever taken.
// One script looks and puts in the same step, so the page cannot move to another site in between, and a file never lands on a site the person was not asked about.
import { badInput, notFound } from "./errors.ts";

/** Runs in the page: finds the upload box and gives it the file, the way a person's pick does (input and change events). */
const PUT = `(a) => {
  const host = (s) => { try { return new URL(s.includes("://") ? s : "https://" + s).hostname.replace(/^www[.]/, "").toLowerCase(); } catch { return ""; } };
  const here = location.hostname.replace(/^www[.]/, "").toLowerCase();
  if (here === "" || host(a.site) !== here) return { error: "site", here: location.hostname };
  const isBox = (e) => !!e && e.tagName === "INPUT" && e.type === "file";
  const boxes = [...document.querySelectorAll("input[type=file]")];
  const name = (e) => ((e.labels && e.labels[0] && e.labels[0].innerText) || e.getAttribute("aria-label") || e.name || e.id || "").replace(/\\s+/g, " ").trim().slice(0, 60);
  let el = null;
  if (a.ref) {
    const at = document.querySelector('[data-vyre-ref=' + JSON.stringify(a.ref) + ']');
    if (!at) return { error: "ref" };
    el = isBox(at) ? at : isBox(at.control) ? at.control : at.querySelector("input[type=file]");
    // a styled button or drop area usually holds its hidden box in the same block
    for (let p = at.parentElement; !el && p && p !== document.body; p = p.parentElement) {
      const f = p.querySelectorAll("input[type=file]");
      if (f.length === 1) el = f[0]; else if (f.length > 1) break;
    }
  } else if (boxes.length === 1) el = boxes[0];
  if (!el) {
    window.__vyreRef = window.__vyreRef || 0;
    return { error: boxes.length ? "which" : "none", boxes: boxes.slice(0, 10).map((b) => {
      const ref = b.getAttribute("data-vyre-ref") || ("e" + (++window.__vyreRef));
      b.setAttribute("data-vyre-ref", ref);
      return { ref, name: name(b) };
    }) };
  }
  if (el.disabled) return { error: "disabled" };
  const raw = atob(a.data);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  const dt = new DataTransfer();
  dt.items.add(new File([bytes], a.name, { type: a.mime }));
  el.files = dt.files;
  const field = name(el);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
  return { ok: true, size: bytes.length, field };
}`;

export function uploadScript(args: Record<string, unknown>): string {
  const s = (k: string): string => (typeof args[k] === "string" ? (args[k] as string) : "");
  if (!s("name") || typeof args["data"] !== "string") throw badInput("There is no file to upload.");
  return `(${PUT})(${JSON.stringify({ site: s("site"), ref: s("ref"), name: s("name"), mime: s("mime"), data: s("data") })})`;
}

interface Put {
  ok?: boolean;
  size?: number;
  field?: string;
  error?: string;
  here?: string;
  boxes?: Array<{ ref: string; name: string }>;
}

/** The tool's answer, or the refusal in words that say what to do next. */
export function uploadAnswer(args: Record<string, unknown>, r: Put): Record<string, unknown> {
  if (r.ok) return { ok: true, name: String(args["name"]), size: r.size ?? 0, ...(r.field ? { field: r.field } : {}) };
  if (r.error === "site")
    throw badInput(`The tab is on ${r.here || "a page with no web address"}, not ${String(args["site"])}. Nothing was uploaded. Give site as the host of the page that has the upload box.`);
  if (r.error === "ref") throw notFound(`There is no element ${String(args["ref"])} on this page. Take a new snapshot, or leave ref out.`);
  if (r.error === "disabled") throw badInput("That upload box is switched off. Finish the earlier steps of the page first.");
  if (r.error === "which")
    throw badInput(`This page has more than one upload box. Call again with ref: ${(r.boxes ?? []).map((b) => (b.name ? `${b.ref} (${b.name})` : b.ref)).join(", ")}.`);
  throw badInput("This page has no upload box. Open the step of the page that asks for the file, then call this again.");
}
