// The markup of the Work surface: icons, faces, the strip, the page area, the terminal, the capsule, the list. Pure functions of what the surface holds (`Vw`); every value from data goes through esc().
import { faceSvg, normState } from "../faces/draw.ts";
import { esc } from "../esc.ts";
import { standIn } from "./pages.ts";
import type { ClosedTab, Line, ListRow, PageKind, TabInfo, TermInfo, TermView, Tone, WorkState } from "./queries.ts";

export const P = (d: string, w = 1.5): string => `<svg class="ic" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
export const I = {
  back: P('<path d="M9.5 3.5L5 8l4.5 4.5"/>'),
  fwd: P('<path d="M6.5 3.5L11 8l-4.5 4.5"/>'),
  reload: P('<path d="M13 8a5 5 0 1 1-1.6-3.7M13 2.5V5h-2.5"/>'),
  plus: P('<path d="M8 3v10M3 8h10"/>'),
  x: P('<path d="M4.5 4.5l7 7M11.5 4.5l-7 7"/>', 1.4),
  chev: P('<path d="M6.5 4.5L10 8l-3.5 3.5"/>'),
  hand: P('<path d="M5.5 8V4.2a1 1 0 0 1 2 0V7M7.5 6.5V3.2a1 1 0 0 1 2 0V7M9.5 7V4.2a1 1 0 0 1 2 0V9.5c0 2.2-1.4 4-3.8 4-1.6 0-2.4-.7-3.4-2L2.6 9.3a1 1 0 0 1 1.5-1.3L5.5 9.4"/>'),
  chat: P('<path d="M3 4.5A1.5 1.5 0 0 1 4.5 3h7A1.5 1.5 0 0 1 13 4.5v5A1.5 1.5 0 0 1 11.5 11H7l-3 2.5V11h-.5"/>'),
  prompt: P('<path d="M3 4.5l4 3.5-4 3.5M8.5 12h4.5"/>'),
  tab: P('<rect x="2.5" y="3.5" width="11" height="9" rx="2"/><path d="M2.5 6.5h11"/>'),
  mail: P('<rect x="2.5" y="3.5" width="11" height="9" rx="2"/><path d="M3 5l5 3.8L13 5"/>'),
  bolt: P('<path d="M9 2L4.5 9H8l-1 5 4.5-7H8z"/>'),
  orbit: P('<circle cx="8" cy="8" r="2.4"/><ellipse cx="8" cy="8" rx="6" ry="2.6" transform="rotate(-25 8 8)"/>'),
  cal: P('<rect x="2.5" y="3.5" width="11" height="10" rx="2"/><path d="M2.5 6.8h11M5.5 2v3M10.5 2v3"/>'),
  loop8: P('<path d="M5.2 10.5C3.4 10.5 2.5 9.4 2.5 8s.9-2.5 2.7-2.5C8 5.5 8 10.5 10.8 10.5c1.8 0 2.7-1.1 2.7-2.5s-.9-2.5-2.7-2.5C8 5.5 8 10.5 5.2 10.5z"/>'),
  globe: P('<circle cx="8" cy="8" r="5.5"/><path d="M2.5 8h11M8 2.5c2 2 2 9 0 11M8 2.5c-2 2-2 9 0 11"/>'),
  pr: P('<circle cx="4.5" cy="4" r="1.5"/><circle cx="4.5" cy="12" r="1.5"/><circle cx="11.5" cy="12" r="1.5"/><path d="M4.5 5.5v5M11.5 10.5V7a2 2 0 0 0-2-2H8"/>'),
  site: P('<rect x="2.5" y="3" width="11" height="10" rx="2"/><path d="M2.5 6h11M5 4.5h.01M7 4.5h.01"/>'),
  clock: P('<circle cx="8" cy="8" r="5.5"/><path d="M8 5v3.2l2 1.3"/>'),
};
export const ICON: Record<PageKind, string> = { findy: I.mail, inst: I.bolt, apollo: I.orbit, cal: I.cal, meta: I.loop8, site: I.site, pr: I.pr, blank: I.globe };

export type Item = (TabInfo & { web: true }) | (TermInfo & { web: false });
export interface Cap {
  face: string;
  text: string;
  tone: Tone;
}
export interface Ui {
  active: string | null;
  menu: boolean;
  sub: boolean;
  waking: string | null;
  note: string;
  /** The terminal being taken: its line to type in shows at once, what is typed waits until control is there. */
  taking: string | null;
  /** The terminal the Space said yes for: ours, though the news of it may come much later on a slow line. */
  given: string | null;
  /** The terminals where commands may not have arrived: how many, and whether all of it was typed at a hidden prompt (line.ts). */
  unsent: Map<string, { count: number; hidden: boolean }>;
}
/** What the markup is made from: the state, what the person has open, the front item, the front terminal's output, the list. */
export interface Vw {
  state: WorkState | null;
  ui: Ui;
  cur: Item | undefined;
  termView: TermView | null;
  listData: { line: string; rows: ListRow[] } | null;
}
export const agentName = (k: string | undefined): string => (k ? k.charAt(0).toUpperCase() + k.slice(1) : "");
const zz = (state: WorkState | null, t: Item): boolean => !!state && (state.asleep || (t.web ? !!t.asleep : !!t.finished));

export const capOf = (vw: Vw, t: Item | undefined): Cap | null => {
  const { state, ui } = vw;
  if (!state) return null;
  const lost = t && ui.unsent.get(t.id);
  if (lost) return { face: "me", text: `${lost.hidden ? "What you typed" : lost.count === 1 ? "A command" : `${lost.count} commands`} may not have arrived. Check before you go on.`, tone: "idle" };
  if (state.control) return { face: "me", text: "You have control", tone: "idle" };
  const ln: Line | null = t ? t.line : null;
  if (ui.note) return { face: (t && t.agent) || (ln && ln.agent) || "sage", text: ui.note, tone: "idle" };
  return ln ? { face: ln.agent, text: ln.text, tone: ln.tone } : null;
};

/* ---------- faces ---------- */
export const face = (vw: Vw, k: string | undefined, s: number, st: string): string => {
  if (k === "me") return `<span class="vf" data-agent="me" style="--s:${s}px"><span class="vf-i" style="width:${s}px;height:${s}px;font-size:${Math.round(s * 0.5)}px">${esc((vw.state?.me?.name ?? "You").charAt(0))}</span></span>`;
  // the agent's face is the shared one (ui/src/v2/faces)
  return `<span class="vf v2-faces" data-agent="${esc(k)}" data-state="${esc(normState(st))}" role="img" aria-label="${esc(agentName(k))}" style="width:${s}px;height:${s}px">${faceSvg(k ?? "agent", s, normState(st))}</span>`;
};

/* ---------- html ---------- */
const tabHtml = (vw: Vw, t: Item): string => {
  const { state, ui } = vw;
  const on = ui.active === t.id;
  const z = zz(state, t);
  const working = !!state && !state.asleep && (t.web ? !!t.working && !t.asleep : t.running);
  const driver = state?.control && on ? "" : working ? face(vw, t.agent, 16, "working") : "";
  const nm = t.web ? t.title : t.running && t.minutes != null ? `${t.name}, ${t.minutes} min` : t.name;
  const me = !!state?.control && on;
  return `<div class="w-tab${on ? " on" : ""}${z ? " zz" : ""}${t.web ? "" : " tm"}${me ? " me" : ""}" role="tab" tabindex="0" aria-selected="${on}" data-a="wtab" data-id="${esc(t.id)}" title="${esc(nm)}"><span class="w-fi">${t.web ? ICON[t.icon] ?? I.globe : I.prompt}</span><span class="w-tt">${esc(nm)}</span>${driver ? `<span class="w-af">${driver}</span>` : ""}<button class="w-x" data-a="wx" data-id="${esc(t.id)}" aria-label="Close ${esc(nm)}" title="Close">${I.x}</button></div>`;
};
const menuHtml = (vw: Vw): string => {
  const { state, ui } = vw;
  if (!ui.menu || !state) return "";
  if (ui.sub) {
    const c: ClosedTab[] = state.closed;
    return `<div class="w-menu" role="menu"><button class="w-mi dim" role="menuitem" data-a="wsubx">${I.back}<span>Recently closed</span></button><i class="w-hr"></i>${c.length ? c.map((x, i) => `<button class="w-mi" role="menuitem" data-a="wrest" data-i="${i}">${ICON[x.icon] ?? I.globe}<span>${esc(x.title)}</span><em>${esc(x.at)}</em></button>`).join("") : '<p class="w-mn">Nothing closed today</p>'}</div>`;
  }
  return `<div class="w-menu" role="menu"><button class="w-mi" role="menuitem" data-a="wnew">${I.tab}<span>New tab</span></button><button class="w-mi" role="menuitem" data-a="wnewterm">${I.prompt}<span>New terminal</span></button><i class="w-hr"></i><button class="w-mi" role="menuitem" data-a="wsub">${I.clock}<span>Recently closed</span>${I.chev}</button></div>`;
};
export const stripHtml = (vw: Vw): string => {
  const s = vw.state!;
  return `<div class="w-strip"><div class="w-tabs" role="tablist" aria-label="Pages and terminals">${s.tabs.map((t) => tabHtml(vw, { ...t, web: true })).join("")}${s.terms.length ? '<i class="w-sep"></i>' : ""}${s.terms.map((x) => tabHtml(vw, { ...x, web: false })).join("")}<span class="w-pl"><button class="w-ib" data-a="wplus" aria-label="New tab or terminal" aria-haspopup="menu" title="New">${I.plus}</button>${menuHtml(vw)}</span></div>
<div class="w-sa"><button class="w-ib${s.control ? " on" : ""}" data-a="whand" aria-label="${s.control ? "Give back" : "Take control"}" aria-pressed="${s.control}" title="${s.control ? "Give back" : "Take control"}">${I.hand}</button></div></div>`;
};

export const pageHtml = (t: TabInfo): string => {
  const p = t.page;
  if (p.kind === "stand-in") return standIn(p.page, p.done ?? 0, p.total ?? 94);
  if (p.kind === "none") return `<div class="w-asleep"><p>${esc(p.why)}</p></div>`;
  return "";
};

export const termLinesHtml = (v: TermView | null, control: boolean, running: boolean): string => {
  const ls = v?.lines ?? [];
  const cr = '<b class="g-cr"></b>';
  return ls.map((l, i) => (l[0] === "p" ? `<div class="g-l"><i>$</i> ${esc(l[1])}` : `<div class="g-l ${l[0]}">${esc(l[1])}`) + (running && !control && i === ls.length - 1 ? cr : "") + "</div>").join("");
};
/** The person types in this terminal: they hold it, or are taking it. */
export const typesIn = (vw: Vw, id: string): boolean => !!vw.state?.control || vw.ui.taking === id;
const termHtml = (vw: Vw, x: TermInfo): string => {
  const mine = typesIn(vw, x.id);
  const running = x.running && !x.finished;
  const cr = '<b class="g-cr"></b>';
  const prompt = running && !mine ? "" : `<div class="g-prompt"><i>$</i>${mine ? `<input data-in="term" data-term="${esc(x.id)}" spellcheck="false" autocomplete="off" autocapitalize="off" aria-label="Command">` : cr}</div>`;
  return `<div class="g-term"><div class="g-tout">${termLinesHtml(vw.termView, mine, running)}${x.finished ? `<div class="g-fin">${esc(x.finished)}</div>` : ""}${prompt}</div></div>`;
};

export const mainHtml = (vw: Vw): string => {
  const { ui } = vw;
  const s = vw.state!;
  const t = vw.cur;
  const cap = capOf(vw, t);
  let inner = "";
  if (s.asleep) inner = `<div class="w-asleep"><p>Asleep. Wakes when someone needs it.</p><button class="w-btn" data-a="wwake">Wake</button></div>`;
  else if (!t) inner = '<div class="w-asleep"><p>Nothing is open</p></div>';
  else if (t.web && ui.waking === t.id) inner = `<div class="w-asleep"><p>Asleep since ${esc(t.asleep ?? s.since ?? "")}</p></div>`;
  else if (t.web) {
    const sign = !!t.signin;
    const host = t.url.split("/")[0] ?? "";
    const rest = t.url.indexOf("/") >= 0 ? t.url.slice(t.url.indexOf("/")) : "";
    inner = `<div class="w-adr"><span class="w-ab off" aria-hidden="true">${I.back}</span><span class="w-ab off" aria-hidden="true">${I.fwd}</span><button class="w-ab" data-a="wreload" aria-label="Reload" title="Reload">${I.reload}</button><span class="w-au">${esc(host || t.title)}<em>${esc(rest)}</em></span></div>
  <div class="w-pgw"><div class="w-pg g-page" data-pg>${sign ? `<div class="g-ghost">${pageHtml(t)}</div>` : pageHtml(t)}</div>${sign ? `<div class="w-sheet" role="dialog" aria-label="Sign in"><h3>${esc(t.title.split(" ")[0] ?? "")} needs your sign-in</h3><p>${esc(agentName(t.agent))} stopped at the login page.</p><div class="w-sh"><button class="w-btn pri" data-a="wsignin">Sign in here</button><button class="w-btn" data-a="wmychrome">Run in my Chrome</button></div></div>` : ""}
  <div class="w-ptr" data-ptr></div></div>`;
  } else inner = termHtml(vw, t);
  const showCap = !s.asleep && cap;
  const capText = s.control ? `<button class="w-ct" data-a="wgive" aria-label="Give back" title="Give back">${esc(cap?.text)}</button>` : `<span class="w-ct">${esc(cap?.text)}</span>`;
  return `<div class="w-main" data-main>${inner}${showCap ? `<div class="w-cap" data-cap><span class="w-cf">${face(vw, cap.face, 28, cap.tone)}</span>${capText}<button class="w-ib" data-a="wchat" aria-label="Open the chat" title="Open the chat">${I.chat}</button></div>` : ""}</div>`;
};

export const listHtml = (vw: Vw): string => {
  const d = vw.listData;
  if (!d) return '<div class="w-list"><p class="w-ll">Nothing to show here yet</p></div>';
  return `<div class="w-list"><p class="w-ll">${esc(d.line)}</p>
<div class="w-lr">${d.rows.map((r) => `<button class="w-row" data-a="wopen" data-id="${esc(r.id)}"><span class="w-ri">${I.tab}</span><b>${esc(r.name)}</b><span class="w-rs">${esc(r.summary)}</span><span class="w-rw">${r.asleep ? "" : face(vw, r.agent, 20, "working")}</span><span class="w-rt">${esc(r.when)}</span></button>`).join("")}</div></div>`;
};
