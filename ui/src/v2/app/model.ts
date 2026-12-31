// The App surface's logic and markup with no browser in it: state in, a string out, one function per press. index.ts draws it.
// Views in this slice: gallery (apps agents built, and the card of one), build (the proposal and Build it) and site (one deployed site or app as its own page).
// Every value from data goes through esc(). A secret variable's value never reaches this surface; the Vault holds it (GAPS.md).
import { shape } from "../shape.ts";
import { CastName, castName } from '../cast.ts';
import { esc, safeHref } from "../esc.ts";
import { faceSvg, normState } from "../faces/draw.ts";
import type { SurfaceAction, SurfaceData, SurfaceTarget } from "../surface.ts";
import { pic } from "./pics.ts";
import type { AppCard, BuildPlan, LogLine, Page, Seg, Site } from "./queries.ts";
import { createBoard } from "./board.ts";
import type { BoardState } from "./board.ts";
import type { TableOptions } from "../table/index.ts";

export type ViewName = "gallery" | "build" | "site" | "app";
export const asView = (v: string | undefined): ViewName => (v === "build" || v === "site" || v === "app" ? v : "gallery");

export interface Host {
  data: SurfaceData;
  /** the surface's clock: how long ago something was is counted from it */
  now?(): number;
  onAction(a: SurfaceAction): void;
  onOpen(t: SurfaceTarget): void;
  changed(): void;
}

const P = (d: string, w = 1.6): string => `<svg class="ic" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const I = { check: P('<path d="M3.5 8.4l2.9 2.9 6-6.6"/>'), chevD: P('<path d="M4.5 6.5L8 10l3.5-3.5"/>'), x: P('<path d="M4 4l8 8M12 4l-8 8"/>'),
  table: P('<rect x="2.5" y="3" width="11" height="10" rx="1.5"/><path d="M2.5 6.5h11M6.5 6.5V13"/>'), bolt: P('<path d="M9 2L4.5 9H8l-1 5 4.5-7H8z"/>'),
  apps: P('<rect x="2.8" y="2.8" width="4.2" height="4.2" rx="1.2"/><rect x="9" y="2.8" width="4.2" height="4.2" rx="1.2"/><rect x="2.8" y="9" width="4.2" height="4.2" rx="1.2"/><rect x="9" y="9" width="4.2" height="4.2" rx="1.2"/>'),
  book: P('<path d="M3.5 3.5h6.5a2 2 0 012 2v7.5H5.5a2 2 0 01-2-2z"/><path d="M6 6.5h3.5"/>') };
const face = (k: string, s = 22, state = "idle"): string => `<span class="vf v2-faces" data-agent="${esc(k)}" data-size="${s}" data-state="${esc(state)}" style="--s:${s}px">${faceSvg(k, s, normState(state))}</span>`;
const U = (t: string): string => `<span class="u">${esc(t)}</span>`;
const seg = (x: Seg[]): string => x.map((p) => (typeof p === "string" ? esc(p) : `<b>${esc(p.b)}</b>`)).join("");
const numWord = (n: number): string => ["No", "One", "Two", "Three", "Four", "Five", "Six"][n] ?? String(n);
const joinW = (a: string[]): string => (a.length < 2 ? a.join("") : a.slice(0, -1).join(", ") + " and " + a[a.length - 1]);

/** A frame for a page the surface draws itself from a few words. The words go through esc; nothing from the page is ever put in an element's attributes. */
const swSite = (live: Page, pv: Page | null, mode: "live" | "preview", changed: string[]): string => {
  const c = mode === "preview" && pv ? pv : live, btn = c.btn ?? live.btn ?? "";
  const mk = (k: string, inner: string, cls = ""): string => (mode === "preview" && changed.includes(k) ? `<div class="sw-c ${cls}"><span class="sw-l">Changed</span>${inner}</div>` : inner);
  const pr = (n: string, p: number, star: boolean): string => `<div class="pc${star ? " star" : ""}"><div class="pn">${n}${star ? "<em>Most chosen</em>" : ""}</div><div class="pp2"><b>$${p}</b><span>${c.price ? "a seat, billed monthly" : "per seat"}</span></div></div>`;
  return `<div class="sw"><nav><b>${CastName("northwind")}</b><span>Plans</span><span>Clinics</span><span class="nb">${esc(btn)}</span></nav>
    <section class="hero">${mk("hero", `<h1>${esc(c.hero)}</h1>`)}<p>${CastName("northwind")} texts your patients before a visit, so fewer of them miss it. It is set up in an afternoon.</p>${mk("btn", `<span class="bt">${esc(btn)}</span>`, "inl")}</section>
    <section class="plans"><h2>Three plans</h2>${mk("price", `<div class="sw-pr">${pr("Starter", 9, false)}${pr("Team", 29, c.price)}${pr("Business", 59, false)}</div>`)}</section>
    <section class="talk"><h2>Talk to us</h2><div class="fr"><div class="in">Your name</div><div class="in">Clinic</div><div class="in wide">Email</div></div><span class="bt dk">Send</span></section>
    <footer>${CastName("northwind")}, hello@northwind.example</footer></div>`;
};

export interface Model {
  state: State;
  board: BoardState;
  ready: Promise<void>;
  html(): string;
  press(a: string, d: Record<string, string>): Promise<void>;
  type(field: "logq" | "var" | "draft" | "why", value: string, name?: string): void;
  tableOptions(): TableOptions;
  say(text: string): boolean;
  hint(): string;
  setView(v: string | undefined, id?: string): void;
  settle(): Promise<void>;
  destroy(): void;
}

interface State {
  view: ViewName;
  id: string;
  apps: AppCard[] | null;
  gcard: string | null;
  drafting: string | null;
  plan: BuildPlan | null;
  building: boolean;
  built: number;
  site: Site | null;
  mode: "live" | "preview";
  review: boolean;
  open: string | null;
  q: string;
  qd: boolean;
  logs: LogLine[];
  logsFailed: boolean;
  failed: boolean;
  went: boolean;
  ver: number | null;
  vedit: string | null;
  vval: string;
  dnote: string;
  error: string | null;
}

export function createModel(host: Host, init: { view?: string; id?: string; start?: string[] | undefined }): Model {
  const t = init.start ?? [];
  const has = (k: string): boolean => t.includes(k);
  const s: State = { view: asView(init.view), id: init.id || (init.view === "build" || init.view === "app" ? "outreach" : "website"), apps: null, gcard: null, drafting: null, plan: null, building: false, built: 0, site: null, mode: "live", review: false, open: null, q: "", qd: false, logs: [], logsFailed: false, failed: false, went: false, ver: null, vedit: null, vval: "", dnote: "", error: null };
  const changed = (): void => host.changed();
  /** The last thing the shell threw from a callback; a surface does not stop for the shell's mistakes, and a test can read it. */
  let shellError = "";
  const act = (a: SurfaceAction): void => { try { host.onAction(a); } catch (e) { shellError = e instanceof Error ? e.message : String(e); } };
  const open = (x: SurfaceTarget): void => { try { host.onOpen(x); } catch (e) { shellError = e instanceof Error ? e.message : String(e); } };
  const pending = new Set<Promise<unknown>>();
  const track = <T,>(p: Promise<T>): Promise<T> => { pending.add(p); const d = (): void => { pending.delete(p); }; p.then(d, d); return p; };
  let stop: (() => void) | null = null;
  const board = createBoard({ data: host.data, ...(host.now ? { now: () => host.now!() } : {}), act, open, changed });

  const load = async (): Promise<void> => {
    const { view, id } = s;
    const left = (): boolean => s.view !== view || s.id !== id; // another one was opened while this was read
    try {
      if (s.view === "gallery") {
        s.apps = (await host.data.get("apps.list")) as AppCard[];
        const g = t.find((x) => x.startsWith("gcard=")); if (g) s.gcard = g.slice(6);
        for (const k of ["site", "emails", "form"]) if (has(k) && s.apps.some((a) => a.id === k)) s.gcard = k;
        if (s.gcard === "site" || has("deploys") || has("logs") || has("preview") || has("failed")) s.site = (await host.data.get("site.get", { id: "website" })) as Site;
      } else if (s.view === "app") {
        await board.load(s.id, t);
      } else if (s.view === "build") {
        const plan = (await host.data.get("build.get", { id })) as BuildPlan;
        if (left()) return;
        s.plan = plan;
        if (has("building") || has("built")) { s.building = true; if (has("built")) s.built = 7; await ack("build.start", { id: s.id }); watchBuild(); }
      } else {
        const site = (await host.data.get("site.get", { id })) as Site;
        if (left()) return;
        s.site = site;
        if (has("preview")) s.mode = "preview";
        if (has("review")) { s.mode = "preview"; s.review = true; }
        if (has("deploys")) s.open = "deploys";
        if (has("logs")) { s.open = "logs"; s.q = "the errors from the contact form yesterday"; s.qd = true; s.logs = (await host.data.get("site.logs", { id: s.id, q: s.q })) as LogLine[]; }
        if (has("failed") && s.site.failed) { s.failed = true; s.open = "deploys"; }
        if (has("visits")) s.open = "visits";
        if (has("vars")) s.open = "vars";
      }
    } catch {
      if (left()) return;
      s.error = "This could not be loaded. Nothing was changed.";
    }
    if (s.site?.failed && s.view === "site") s.failed = true;
    changed();
  };
  let ready = load();

  const watchBuild = (): void => { stop?.(); stop = host.data.watch("build.progress", { id: s.id }, (v) => { s.built = Math.max(s.built, Number(v) || 0); changed(); }); };
  const ack = async (a: string, input: unknown): Promise<boolean> => { try { const r = (await host.data.act(a, input)) as { ok?: boolean }; return r.ok !== false; } catch { return false; } };

  /* ---------- gallery ---------- */
  const gcardHTML = (): string => {
    const a = s.apps?.find((x) => x.id === s.gcard); if (!a) return "";
    const head = `<header class="cd-h"><div class="t"><h3>${esc(a.name)}</h3><p>${esc(a.for)}</p>${a.byName ? `<p class="b">Built by ${esc(a.byName)}</p>` : ""}</div><button class="ap-ib" data-shut data-act="gclose" aria-label="Close" title="Close">${I.x}</button></header>`;
    if (a.id === "site" && s.site) {
      const D = s.site;
      const row = (k: string, sentence: string, body: string): string => { const o = s.open === k; return `<section class="sr${o ? " open" : ""}"><button class="sr-h" data-act="sropen" data-k="${k}" aria-expanded="${o}"><span class="st">${sentence}</span>${I.chevD}</button>${o ? `<div class="sr-b">${body}</div>` : ""}</section>`; };
      const cur = D.deploys.find((d) => d.id === D.cur) ?? D.deploys[0]!;
      const fail = s.failed && D.failed ? failBox(D) : "";
      const rows = D.deploys.map((d) => `<div class="dp-r"><span class="w tn">${esc(d.w)}</span><span class="t">${esc(d.t)}</span>${d.id === D.cur ? '<span class="n">Live now</span>' : `<button class="pw" data-act="xback" data-id="${esc(d.id)}">Go back to this one</button>`}</div>`).join("");
      return `<div class="cd-sc" data-act="gscrim"><div data-closes class="cd" role="dialog" aria-modal="true" aria-label="${esc(a.name)}">${head}<div class="cd-b" data-sc="cd"><div class="cd-t srs">
        ${row("addr", `It lives at ${U(a.addr ?? D.addr)}.`, `<p class="sr-p">${esc(a.addr ?? D.addr)} is hosted by Vyre on this computer.</p>`)}
        ${row("deploys", s.failed ? `The last deploy ${U("failed")}. The site is still on version ${cur.n}.` : `Last deployed ${U(D.deploys[0]!.w.toLowerCase())}. ${D.deploys.length} deploys.`, `${fail}${rows}${s.dnote ? `<p class="sr-p q">${esc(s.dnote)}</p>` : ""}`)}
        ${row("logs", `It logged ${U("lines")} today.`, logsBody())}
        ${row("vars", varsSentence(D), varsBody(D))}
        ${row("preview", D.preview ? `A ${U("preview")} of the next version is ready.` : `Nothing is waiting in a ${U("preview")}.`, previewBody(D))}
        </div><aside class="cd-f"></aside></div></div></div>`;
    }
    const log = (a.log ?? []).map(([w, x]) => `<div class="gx-l"><span class="w">${esc(w)}</span><span>${esc(x)}</span></div>`).join("");
    return `<div class="cd-sc" data-act="gscrim"><div data-closes class="cd" role="dialog" aria-modal="true" aria-label="${esc(a.name)}">${head}<div class="cd-b"><div class="cd-t">${a.addr ? `<div class="gx-k">Address</div><div class="gx-a">${esc(a.addr)}</div>` : ""}${log ? `<div class="gx-k">${esc(a.logTitle ?? "The last three deploys")}</div>${log}` : ""}</div><aside class="cd-f"></aside></div></div></div>`;
  };
  const galleryView = (): string => {
    const apps = s.apps ?? [];
    const draft = s.drafting ? `<button class="gl-c new" data-act="newapp" data-agent="mira"><div class="pic"><span class="spin" style="width:22px;height:22px"></span></div><div class="tx"><div class="r1"><b>Drafting a proposal</b>${face("mira", 20, "working")}</div><div class="for">${esc(s.drafting)}</div><div class="meta"><span>${CastName("mira")} will show you the screens before she builds</span></div></div></button>` : "";
    const cards = apps.map((a) => `<button class="gl-c" data-act="${a.host ? "gopen" : "app"}" data-id="${esc(a.id)}" data-agent="${esc(a.by)}"><div class="pic">${pic(a.pic)}</div><div class="tx"><div class="r1"><b>${esc(a.name)}</b>${a.byName ? face(a.by, 20) : ""}</div><div class="for">${esc(a.for)}</div><div class="meta${a.host ? " two" : ""}">${a.byName ? `<span>Built by ${esc(a.byName)}</span>${a.host ? "" : "<span>·</span>"}` : ""}<span>${esc(a.used)}</span>${a.live ? '<span>·</span><span class="pw" role="button" tabindex="0" data-act="xsite" data-id="outreach">Live</span>' : ""}</div></div></button>`).join("");
    const none = s.apps && !apps.length && !draft ? '<h1 class="sp-h">No apps yet.</h1><p class="sp-s">Ask an agent to build one, and it shows here.</p>' : "";
    return `<div class="ap-body" data-sc="bd"><div class="gl-w">${none}<div class="gl-g">${draft}${cards}</div></div></div>${gcardHTML()}`;
  };

  /* ---------- build ---------- */
  const buildView = (): string => {
    const p = s.plan; if (!p) return "";
    const b = s.built, ing = s.building;
    const st = (n: number): string => (ing ? (b > n ? "done" : b === n ? "now" : "wait") : "");
    const mark = (c: string): string => (c === "done" ? I.check : c === "now" ? '<span class="spin"></span>' : "");
    const stRow = (c: string, ico: string): string => `<div class="st">${ing ? mark(c) : ico}</div>`;
    const sc = p.screens.map((n, i) => { const c = st(1 + i); return `<div class="bl-sc ${c}"><div class="pic" data-agent="mira">${pic(["board", "table", "thread", "chart"][i] ?? "chart")}</div><div class="nm">${c === "done" ? I.check : c === "now" ? '<span class="spin" style="width:13px;height:13px"></span>' : ""}<span>${esc(n)}</span></div></div>`; }).join("");
    const row = (c: string, ico: string, k: string, lines: Seg[][]): string => `<div class="bl-s ${c}" data-agent="mira">${stRow(c, ico)}<div class="k">${k}</div><div class="v">${lines.map((l) => `<div class="ln"><span>${seg(l)}</span></div>`).join("")}</div></div>`;
    const scrCls = ing ? (b > 4 ? "done" : b > 0 ? "now" : "wait") : "";
    const n = p.steps.length;
    const top = `<div class="bl-top" data-agent="mira">${face("mira", 36, ing && b < n ? "working" : "idle")}<div class="t"><b>${CastName("mira")}</b>${ing ? (b >= n ? "Built it" : "Building it now") : "Proposes an app for the goal"}</div></div>`;
    const prog = ing ? `<div class="bl-pr" data-agent="mira"><i style="width:100%;transform:scaleX(${Math.min(1, b / n)})"></i></div>` : "";
    const foot = ing ? (b >= n ? `<div class="bl-go"><button class="ap-b pri lg" data-act="openapp">Open ${esc(p.name)}</button><span>Ready for the goal</span></div>` : `<div class="bl-go"><span>${esc(p.steps[b] ?? "")}</span></div>`) : `<div class="bl-go"><button class="ap-b pri lg" data-act="buildit">Build it</button><span>${esc(p.note)}</span></div>`;
    return `<div class="ap-body" data-sc="bd"><div class="bl">${top}<h2>${esc(p.name)}</h2><p class="sub">${esc(p.sub)}</p>
      ${row(ing ? st(0) : "", I.table, "Data", p.data)}
      <div class="bl-s ${scrCls}" data-agent="mira">${stRow(scrCls, I.apps)}<div class="k">Screens</div><div class="v"><div class="bl-scr">${sc}</div></div></div>
      ${row(ing ? st(5) : "", I.bolt, "Logic", p.logic)}${row(ing ? st(6) : "", I.book, "Skill", p.skill)}${prog}${foot}</div></div>`;
  };

  /* ---------- site ---------- */
  const failBox = (D: Site): string => {
    const f = D.failed; if (!f) return "";
    return `<div class="fb"><div class="k">Waiting for your pick</div><p><b>Where it stopped.</b> Version ${f.n}, ${esc(f.w.toLowerCase())}, at ${esc(f.step)}.</p><p><b>What happened.</b> ${esc(f.why)} ${esc(f.tried)}</p><p><b>What stayed live.</b> ${esc(f.kept)}</p>
      <p class="ways"><span class="pick"><button class="pw" data-act="xfix">Let ${esc(D.byName)} add the page and deploy again</button><em>${esc(D.byName)}’s pick, about 2 min</em></span><span><button class="pw" data-act="xnote" data-n="Pick a version from the list below to go back to.">Go back to an older version</button><em>the site would change</em></span><span><button class="pw" data-act="xleave">Leave it for now</button><em>version ${(D.deploys.find((d) => d.id === D.cur) ?? D.deploys[0]!).n} stays live</em></span></p></div>`;
  };
  const logsBody = (): string => {
    const lr = s.logs;
    const res = s.logsFailed ? '<div class="lg-s">The logs could not be read.</div>' : s.qd ? (lr.length ? `<div class="lg-s">Found ${lr.length} ${lr.length === 1 ? "line" : "lines"}.</div>${lr.map((x) => `<div class="lg-r"><span class="w tn">${esc(x.d)} ${esc(x.t)}</span><span class="t">${esc(x.x)}</span></div>`).join("")}` : `<div class="lg-s">${s.site?.partial ? "No lines found." : "Nothing like that in the last 7 days."}</div>`) : "";
    return `<div class="lg-f"><input data-logq placeholder="Describe what to find, like “the errors from the contact form yesterday”" aria-label="Describe what to find" value="${esc(s.q)}" autocomplete="off"><button class="ap-b" data-act="xlogq">Find</button></div>${res}`;
  };
  const varsSentence = (D: Site): string => {
    const sec = D.vars.filter((x) => x.secret), ex = sec.filter((x) => x.exp > 0 && x.exp <= 14)[0];
    return `It uses ${U(D.vars.length + " variables")}. ${numWord(sec.length)} ${sec.length === 1 ? "is a secret" : "are secrets"}${ex ? `, and <span class="amb">${esc(ex.n)} expires in ${ex.exp} ${ex.exp === 1 ? "day" : "days"}</span>` : ""}.`;
  };
  const varsBody = (D: Site): string => {
    const landing = D.kind === "app" ? "It takes effect at the next deploy." : "It lands in the preview, not on the live site.";
    const rows = D.vars.map((x) => {
      const right = x.secret ? `<span class="vact"><span class="mut">Hidden, held in the Vault</span></span>`
        : s.vedit === x.n ? `<input class="vin" data-vedit data-n="${esc(x.n)}" aria-label="The value of ${esc(x.n)}" value="${esc(s.vval)}" autocomplete="off">` : `<button class="vcell" data-act="xvedit" data-n="${esc(x.n)}" aria-label="Change ${esc(x.n)}">${esc(x.val ?? "")}</button>`;
      const tail = x.secret ? (x.exp > 0 && x.exp <= 14 ? `From ${esc(x.from)}, which <span class="amb">expires in ${x.exp} ${x.exp === 1 ? "day" : "days"}</span>.` : x.exp ? `From ${esc(x.from)}, which expires in ${x.exp} days.` : `From ${esc(x.from)}.`) : "Not a secret.";
      return `<div class="vx"><div class="t1"><code>${esc(x.n)}</code>${right}</div><p class="t2">${esc(x.what)} ${tail}</p></div>`;
    }).join("");
    return `${rows}<p class="sr-p q vfoot">${esc(landing)} Agents use these by name and never see the values. <button class="pw" data-act="xvaultfor">See these ${D.vars.length} in the Vault</button></p>`;
  };
  const previewBody = (D: Site): string => {
    if (!D.preview) return `<p class="sr-p">Nothing is waiting. Ask for a change and it lands here first.</p>`;
    return s.review ? `<p class="sr-p">If you promote it, the live site changes like this:</p><ul class="chg">${D.changes.map((c) => `<li>${esc(c.name)}: ${esc(c.to)}</li>`).join("")}</ul><div class="acts"><button class="ap-b pri" data-act="xsvlive">Make it live</button><button class="ap-b plain" data-act="xsvnot">Not now</button></div>`
      : `<p class="sr-p">It was built at ${esc(D.previewAt)} from today’s changes. Nobody sees it until you make it live.</p><div class="acts"><button class="ap-b" data-act="xsvrev">Review what changes</button></div>`;
  };
  const svHead = (D: Site): string => {
    const cur = D.deploys.find((d) => d.id === D.cur) ?? D.deploys[0]!, isApp = D.kind === "app", top = D.deploys[0]!;
    const addr = `<button class="u" data-act="xsvaddr">${esc(D.addr)}</button>`, ag = `<button class="u" data-act="xsvagent">${esc(D.byName)}</button>`;
    if (s.ver !== null) return `<p class="sp-h">${addr} is live. ${ag} deployed <button class="u" data-act="xsvopen" data-k="deploys">version ${s.ver}</button> just now, and ${isApp ? "it has" : "the site has"} been up for ${D.upDays} days.</p>`;
    if (cur.id !== top.id || s.went) return `<p class="sp-h">${addr} is live on <button class="u" data-act="xsvopen" data-k="deploys">version ${cur.n}</button>. You went back to it just now, and the newer ones are kept.</p>`;
    return `<p class="sp-h">${addr} is live. ${ag} deployed <button class="u" data-act="xsvopen" data-k="deploys">version ${cur.n}</button> ${esc(D.since)}, and ${isApp ? "it has" : "the site has"} been up for ${D.upDays} days.</p>`;
  };
  const row = (k: string, sentence: string, body: string): string => { const o = s.open === k; return `<section class="sr${o ? " open" : ""}"><button class="sr-h" data-act="xsvopen" data-k="${k}" aria-expanded="${o}"><span class="st">${sentence}</span>${I.chevD}</button>${o ? `<div class="sr-b">${body}</div>` : ""}</section>`; };
  const elsewhere = (D: Site): string => `<div class="sw"><section class="hero"><p>This page is not drawn here.</p><button class="bt" data-act="xsvaddr">Open ${esc(D.addr)}</button></section></div>`;
  /** A page from the little the product told: nothing about deploys, a preview, variables, visits or members. */
  const partialView = (D: Site): string => {
    const addr = `<button class="u" data-act="xsvaddr">${esc(D.addr)}</button>`;
    const now = D.isLive === true ? " is live." : D.isLive === false ? " is not live." : "";
    const failLine = D.failed ? '<p class="sp-f">The last build did not finish.</p>' : "";
    const note = s.dnote ? `<p class="sp-n">${esc(s.dnote)}</p>` : "";
    return `<div class="ap-body sp" data-sc="sp"><div class="sp-w"><p class="sp-h">${addr}${now}${D.since ? ` Last changed ${esc(D.since)}.` : ""}</p>${failLine}<div class="sp-fr"><div class="tb"><span class="ad">${esc(D.addr)}</span></div><div class="vw">${elsewhere(D)}</div></div>${note}<div class="srs sp-rs">${row("logs", esc(D.logsLine), logsBody())}</div></div></div>`;
  };
  const siteView = (): string => {
    const D = s.site; if (!D) return "";
    if (D.partial) return partialView(D);
    const isApp = D.kind === "app", top = D.deploys[0]!, prevN = isApp || !D.preview ? 0 : D.changes.length;
    const mode = prevN ? s.mode : "live";
    const lw = joinW(D.changes.map((x) => x.name));
    const sw = isApp ? "" : prevN ? (mode === "live" ? `<p class="sp-s">Showing <span class="on">the live site</span>. <button class="u" data-act="xsvmode" data-m="preview">The preview</button> has ${prevN} ${prevN === 1 ? "change" : "changes"}: ${esc(lw)}.</p>` : `<p class="sp-s">Showing <span class="on">the preview</span>, with ${prevN === 1 ? "its change" : prevN + " changes"} marked: ${esc(lw)}. <button class="u" data-act="xsvmode" data-m="live">The live site</button> has not changed.</p>`) : '<p class="sp-s">Showing <span class="on">the live site</span>. Nothing is waiting in a preview.</p>';
    const failLine = s.failed && D.failed ? `<p class="sp-f">Version ${D.failed.n} did not go live. <button class="u" data-act="xsvopen" data-k="deploys">See why</button></p>` : "";
    const inner = D.live ? swSite(D.live, D.preview, mode, D.changes.map((c) => c.k)) : elsewhere(D);
    const frame = `<div class="sp-fr"><div class="tb"><span class="ad">${mode === "preview" ? "preview." : ""}${esc(D.addr)}</span></div><div class="vw">${inner}</div></div>`;
    const bar = mode === "preview" ? (s.review ? `<div class="sp-rv"><p>If you make it live, visitors see this:</p><ul>${D.changes.map((x) => `<li><span class="fo">${esc(x.from)}</span><span class="to">${esc(x.to)}</span></li>`).join("")}</ul><div class="acts"><button class="ap-b pri" data-act="xsvlive">Make it live</button><button class="ap-b plain" data-act="xsvnot">Not now</button></div></div>` : `<div class="sp-rv"><div class="acts"><button class="ap-b" data-act="xsvrev">Review what changes</button></div></div>`) : "";
    const note = !isApp && D.note ? `<p class="sp-n">${esc(D.note)}</p>` : "";
    const drows = D.deploys.map((d) => `<div class="dp-r"><span class="w tn">Version ${d.n}, ${esc(d.w)}</span><span class="t">${esc(d.by)} ${esc(d.t.charAt(0).toLowerCase() + d.t.slice(1))}</span>${d.id === D.cur ? '<span class="n">Live now</span>' : `<button class="pw" data-act="xsvback" data-id="${esc(d.id)}">Go back to this one</button>`}</div>`).join("");
    const curN = (D.deploys.find((d) => d.id === D.cur) ?? top).n;
    const r1 = row("deploys", s.failed && D.failed ? `Version ${D.failed.n} ${U("failed")} at ${esc(D.failed.w.replace("Today ", ""))}. Version ${curN} is still live.` : `${U(D.deploys.length + " deploys")}, the last by ${esc(top.by)}.`, `${s.failed ? failBox(D) : ""}${drows}${s.dnote ? `<p class="sr-p q">${esc(s.dnote)}</p>` : ""}`);
    const r2 = row("logs", esc(D.logsLine), logsBody());
    const r3 = row("vars", varsSentence(D), varsBody(D));
    const r4 = row("visits", esc(D.visitsLine), `${D.visits.map(([a, b]) => `<div class="lg-r"><span class="w tn">${esc(a)}</span><span class="t tn">${esc(b)}</span></div>`).join("")}${isApp ? '<p class="sr-p q"><button class="pw" data-act="xsvmembers">Change who can open it</button></p>' : ""}`);
    return `<div class="ap-body sp" data-sc="sp"><div class="sp-w">${svHead(D)}${isApp ? `<p class="sp-s">${esc(joinW(D.members))} can open it. Anyone else asks first.</p>` : sw}${failLine}${frame}${bar}${note}<div class="srs sp-rs">${r1}${r2}${r3}${r4}</div></div></div>`;
  };

  const html = (): string => {
    if (s.error) return `<div class="ap-body"><div class="gl-w"><p class="sp-h">${esc(s.error)}</p><p><button class="ap-b" data-act="reload">Try again</button></p></div></div>`;
    if (s.view === "gallery" ? !s.apps : s.view === "site" && !s.site) return `<div class="ap-body"><div class="gl-w">${shape(s.view === "gallery" ? "tiles" : "rows")}</div></div>`;
    return s.view === "app" ? board.html() : s.view === "build" ? buildView() : s.view === "site" ? siteView() : galleryView();
  };

  const take = (r: unknown): void => { s.site = r as Site; };
  /** An effect on a site, then the site read again: what the product says it is now is what is drawn. */
  const change = async (a: string, input: unknown): Promise<void> => {
    const { id } = s;
    await host.data.act(a, input);
    const site = await host.data.get("site.get", { id });
    if (s.id === id) take(site);
  };
  const press = async (a: string, d: Record<string, string>): Promise<void> => {
    const id = d["id"] ?? "", k = d["k"] ?? "";
    if (s.view === "app") { await board.press(a, d); return; }
    switch (a) {
      case "gopen": s.gcard = id; s.open = null; if (id === "site" && !s.site) s.site = (await host.data.get("site.get", { id: "website" })) as Site; break;
      case "app": open({ kind: "app", id }); return;
      case "xsite": open({ kind: "site", id: id || s.id }); return;
      case "newapp": open({ kind: "app", id: "new", start: ["build"] } as SurfaceTarget); return;
      case "reload": s.error = null; changed(); ready = load(); await ready; break;
      case "gclose": case "gscrim": s.gcard = null; break;
      case "sropen": case "xsvopen": s.open = s.open === k ? null : k; break;
      case "buildit": if (await ack("build.start", { id: s.id })) { s.building = true; s.built = 0; watchBuild(); act({ type: "build" }); } break;
      case "openapp": open({ kind: "app", id: s.id }); return;
      case "xsvaddr": { const D = s.site, u = D ? safeHref("https://" + D.addr) : null; if (u) open({ kind: "url", id: u }); return; }
      case "xsvagent": open({ kind: "agent", id: s.site?.by ?? "mira" }); return;
      case "xsvmembers": open({ kind: "tool", id: "members" }); return;
      case "xvaultfor": open({ kind: "vault", for: s.id } as SurfaceTarget); return;
      case "xsvmode": s.mode = d["m"] === "preview" ? "preview" : "live"; s.review = false; break;
      case "xsvrev": s.review = true; break;
      case "xsvnot": s.review = false; s.mode = "live"; break;
      case "xsvlive": case "xpromote": { try { await change("site.promote", { id: s.id }); s.review = false; s.mode = "live"; s.ver = s.site?.deploys[0]?.n ?? null; act({ type: "change", text: "Site: make the preview live", app: s.id }); } catch { s.dnote = "It could not go live. Nothing was changed."; } break; }
      case "xsvback": case "xback": { try { await change("site.back", { id: s.id, deploy: id }); s.went = true; s.ver = null; s.failed = false; s.dnote = s.site?.note ?? ""; act({ type: "change", text: "Site: go back to a version", app: s.id }); } catch { s.dnote = "It could not go back. Nothing was changed."; } break; }
      case "xfix": case "xsvfix": { try { await change("site.fix", { id: s.id }); s.failed = false; s.ver = s.site?.deploys[0]?.n ?? null; s.dnote = s.site?.note ?? ""; act({ type: "change", text: "Site: fix the build and deploy again", app: s.id }); } catch { s.dnote = `${CastName("mira")} could not fix it. Nothing was changed.`; } break; }
      case "xnote": s.dnote = d["n"] ?? ""; break;
      case "xleave": s.open = null; break;
      case "xlogq": s.qd = true; s.logsFailed = false; try { s.logs = (await host.data.get("site.logs", { id: s.id, q: s.q })) as LogLine[]; } catch { s.logs = []; s.logsFailed = true; } break;
      case "xvedit": { const v = s.site?.vars.find((x) => x.n === d["n"]); if (v && !v.secret) { s.vedit = v.n; s.vval = v.val ?? ""; } break; }
      case "xvsave": await saveVar(); return;
      default: return;
    }
    changed();
  };
  const saveVar = async (): Promise<void> => {
    const n = s.vedit; if (!n) return;
    const v = s.vval.trim(), old = s.site?.vars.find((x) => x.n === n)?.val;
    s.vedit = null;
    if (v && v !== old) { try { await change("site.var", { id: s.id, name: n, value: v }); act({ type: "change", text: `Site: change ${n}`, app: s.id }); } catch { s.dnote = "It could not be changed. Nothing was changed."; } }
    changed();
  };

  const type = (field: "logq" | "var" | "draft" | "why", value: string, name?: string): void => { if (field === "why") board.extra.state.why = value; else if (field === "draft") { if (name) board.state.drafts[name] = value; } else if (field === "logq") s.q = value; else s.vval = value; };
  const say = (text: string): boolean => {
    const v = text.trim(); if (!v) return false;
    if (s.view === "gallery") { void track(host.data.act("app.describe", { text: v }).then((r) => { s.drafting = (r as { drafting: string }).drafting; changed(); act({ type: "describe", text: v }); })); return true; }
    if (s.view === "site" && s.site && s.site.kind === "site") { void track(change("site.ask", { id: s.id, text: v }).then(() => { s.mode = "preview"; s.review = false; changed(); act({ type: "change", text: v, app: s.id }); }, () => { s.dnote = "That could not be sent. Nothing was changed."; changed(); })); return true; }
    if (s.view === "site" || s.view === "app") { act({ type: "change", text: v, app: s.id }); return true; }
    return false;
  };
  const hint = (): string => (s.view === "app" ? "Describe a change to this app" : s.view === "gallery" ? "Describe what you need" : s.view === "site" ? "Ask for a change to this " + (s.site?.kind === "app" ? "app" : "site") : `Ask ${castName("mira")} to change the proposal`);

  return {
    state: s, board: board.state, get ready() { return ready; }, html, press: (a, d) => track(press(a, d)), type, say, hint, tableOptions: () => board.tableOptions(),
    setView: (v, id) => { const nv = asView(v); if (nv !== s.view || (id && id !== s.id)) { s.view = nv; if (id) s.id = id; s.error = null; ready = load(); } },
    settle: async () => { await ready; while (pending.size) await Promise.allSettled([...pending]); },
    destroy: () => { stop?.(); stop = null; },
  } as Model;
}
