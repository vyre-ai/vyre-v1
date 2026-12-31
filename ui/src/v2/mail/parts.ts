// The Mail surface's types, small helpers, icons, and the frame an HTML mail is drawn in. No state here.
import { esc, safeHref, stripBidi } from "../esc.ts";
import { faceSvg } from "../faces/draw.ts";
import type { SurfaceAction, SurfaceData, SurfaceTarget } from "../surface.ts";
import type { DayEvent, Draft, Found, FoundLetter, Msg, Person } from "./queries.ts";

export type ViewName = "wait" | "mail" | "texts" | "day";
const VIEW_NAMES: ViewName[] = ["wait", "mail", "texts", "day"];
export const VIEWS: [ViewName, string][] = [["wait", "Waiting"], ["mail", "Mail"], ["texts", "Texts"], ["day", "Today"]];
export const asView = (v: string | undefined): ViewName => (VIEW_NAMES.includes(v as ViewName) ? (v as ViewName) : "mail");
export const UNDO_MS = 10000;

export interface Host {
  data: SurfaceData;
  onAction(a: SurfaceAction): void;
  onOpen(t: SurfaceTarget): void;
  /** called after any state change, so the mount can draw again */
  changed(): void;
  now: () => number;
  later: (fn: () => void, ms: number) => void;
}

export interface Sent {
  kind: "sending" | "sent" | "left" | "moved" | "kept" | "said" | "held" | "suppressed" | "failed";
  at: number;
  pin?: boolean;
  to?: string;
  ch?: "mail" | "text";
  note?: string;
  undoable?: boolean;
  /** the Gate's task for a send it holds: what a withdraw names */
  taskId?: string;
  /** the message and the time it leaves: Undo is offered until then */
  messageId?: string;
  holdUntil?: number;
  /** the mail provider has taken it: only then does the line say Sent */
  gone?: boolean;
}
export interface Cmp { mode: "write" | "find"; text: string; draft: Draft | null; found: Found[] | null; fopen: string | null; edit: boolean; note: string }
export const newCmp = (): Cmp => ({ mode: "write", text: "", draft: null, found: null, fopen: null, edit: false, note: "" });

export interface State {
  view: ViewName;
  hostView: ViewName;
  f: string | null;
  tf: string | null;
  open: string | null;
  aopen: string | null;
  sent: Record<string, Sent>;
  drafts: Record<string, string>;
  edit: Record<string, boolean>;
  note: Record<string, string>;
  heart: Record<string, { s: "kept" | "ask" | "noted"; why?: string }>;
  chan: Record<string, "mail" | "text">;
  more: boolean;
  tmore: boolean;
  filed: boolean;
  tfiled: boolean;
  rules: boolean;
  ropen: string | null;
  tnum: string;
  tnumOpen: boolean;
  cmp: Cmp;
  /** a mail written by hand that was thrown away, until it is taken back */
  tossed: Draft | null;
  dadd: { txt: string; time: string; min: number; note: string; done?: DayEvent } | null;
  undone: Record<string, boolean>;
  person: Person | null;
  /** the letter that is open under All mail, and what was read of each */
  lopen: string | null;
  /** the letter this window was opened on, from search */
  one: FoundLetter | "loading" | "failed" | null;
  olderFailed: boolean;
  letters: Record<string, Msg[] | "loading" | "failed">;
  images: Record<string, string>;
  plain: Record<string, boolean>;
  reveal: string | null;
  noscroll: boolean;
  error: string | null;
}

export const ICONS = {
  chevR: '<path d="M6.5 4.5L10 8l-3.5 3.5"/>', tick: '<path d="M3.5 8.4l2.9 2.9 6-6.6"/>', up: '<path d="M8 12.5V3.5M4.5 7L8 3.5 11.5 7"/>', x: '<path d="M4 4l8 8M12 4l-8 8"/>',
  heart: '<path d="M8 13.2S2.6 9.9 2.6 6.2A2.9 2.9 0 018 4.8a2.9 2.9 0 015.4 1.4c0 3.7-5.4 7-5.4 7z"/>', undo: '<path d="M5.5 6.5H10a3 3 0 010 6H6.5"/><path d="M7.5 4L5 6.5 7.5 9"/>',
};
export const ic = (d: string): string => `<svg class="ic" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
export const I = { chevR: ic(ICONS.chevR), tick: ic(ICONS.tick), up: ic(ICONS.up), x: ic(ICONS.x), heart: ic(ICONS.heart), undo: ic(ICONS.undo),
  gear: '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M12 3.5v2.2M12 18.3v2.2M3.5 12h2.2M18.3 12h2.2M6 6l1.6 1.6M16.4 16.4L18 18M6 18l1.6-1.6M16.4 7.6L18 6"/></svg>',
  heartOn: '<svg class="ic" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M8 13.2S2.6 9.9 2.6 6.2A2.9 2.9 0 018 4.8a2.9 2.9 0 015.4 1.4c0 3.7-5.4 7-5.4 7z"/></svg>' };

/** The agent's face comes from the host when it has one (a trusted drawing); the span stays either way. */
export const face = (k: string, s = 18): string => {
  const inner = faceSvg(k, s, "idle");
  return `<span class="v2-faces vf" data-agent="${esc(k)}" data-size="${s}" data-state="idle" style="--s:${s}px">${inner}</span>`;
};
export const slug = (n: string): string => n.toLowerCase().replace(/[^a-z]+/g, "-").replace(/^-|-$/g, "");
export const wordList = (a: string[]): string => (a.length < 2 ? a.join("") : a.slice(0, -1).join(", ") + " and " + a[a.length - 1]);
export const cap = (x: string): string => x.charAt(0).toUpperCase() + x.slice(1).replace(/[.]*$/, ".");
export const para = (t: string): string => t.split("\n").map((l) => `<p>${esc(l)}</p>`).join("");
export const hhmm = (min: number): string => String(Math.floor(min / 60)).padStart(2, "0") + ":" + String(min % 60).padStart(2, "0");
export const firstName = (n: string): string => n.split(" ")[0] ?? n;

/** What a frame may hold: nothing runs, nothing loads from outside unless the person pressed Show pictures, and a link inside it goes nowhere (links are buttons beside the frame, opened by the shell). */
export const MAIL_FRAME_CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src data:";
export const MAIL_FRAME_CSP_PICTURES = "default-src 'none'; style-src 'unsafe-inline'; img-src data: https:";
export function mailFrameDoc(html: string, pictures: boolean, dark: boolean): string {
  const csp = pictures ? MAIL_FRAME_CSP_PICTURES : MAIL_FRAME_CSP;
  return `<!doctype html><html style="color-scheme:${dark ? "dark" : "light"}"><head><base target="_blank"><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}"><meta name="referrer" content="no-referrer"></head><body style="margin:0;font:14px/1.5 system-ui,-apple-system,sans-serif;overflow-wrap:break-word">${html}</body></html>`;
}
export const decode = (s: string): string => s.replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
/** The web addresses a sanitised message links to, so each can be opened through the shell's safe-link path. Only http and https; at most five. */
export function linksOf(html: string): { url: string; host: string }[] {
  const out: { url: string; host: string }[] = [];
  for (const m of html.matchAll(/href="([^"]{1,600})"/g)) {
    const url = decode(m[1] ?? "");
    let host = "";
    if (!safeHref(url) || !/^https?:/i.test(url)) continue;
    try { host = stripBidi(new URL(url).hostname); } catch { continue; }
    if (!out.some((o) => o.url === url)) out.push({ url, host });
    if (out.length === 5) break;
  }
  return out;
}
