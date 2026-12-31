// The `app` view's Deals (with gates), Flow (as an outline) and Calendar. State and markup, no browser. Drawn by board.ts.
// Flow is the prototype's outline form (the one it uses below 900 px): the drawn graph with dragging ("Arrange") is not ported (GAPS.md).
// A deal moves only through its gate; the same gate answers the card, an agent and a person. A strict gate offers no way past.
import { CastName, castName } from '../cast.ts';
import { esc } from "../esc.ts";
import { faceSvg } from "../faces/draw.ts";
import type { SurfaceAction, SurfaceData } from "../surface.ts";
import type { Deal, DealCol, Lead, OutreachData } from "./outreach.ts";

const P = (d: string): string => `<svg class="ic" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const CHECK = P('<path d="M3.5 8.4l2.9 2.9 6-6.6"/>');
const LOCK = P('<rect x="3.5" y="7" width="9" height="6.5" rx="1.6"/><path d="M5.5 7V5.2a2.5 2.5 0 015 0V7"/>');
const SPIN = '<span class="spin" style="width:13px;height:13px"></span>';
const face = (k: string, s = 18, state = "idle"): string => `<span class="vf v2-faces" data-agent="${esc(k)}" data-size="${s}" data-state="${esc(state)}" style="--s:${s}px">${faceSvg(k, s, state === "working" ? "working" : "idle")}</span>`;

const PLANS: Record<string, number> = { Starter: 9, Team: 29, Business: 59 };
const DCOLS: [DealCol, string][] = [["demo", "Demo done"], ["proposal", "Proposal"], ["closing", "Closing"], ["won", "Won"]];
const DCOLN: Record<string, string> = Object.fromEntries(DCOLS);
const NEXTD: Record<string, DealCol> = { demo: "proposal", proposal: "closing", closing: "won" };
const REQ: Record<string, { label: string; word: string; kind: "field" | "check" | "sign"; ag?: string }> = {
  plan: { label: "Plan", word: "a plan", kind: "field" }, seats: { label: "Seats", word: "the seats", kind: "field" }, file: { label: "Proposal file", word: "the proposal file", kind: "sign" },
  amount: { label: "Amount", word: "an amount", kind: "field" }, close: { label: "Close date", word: "a close date", kind: "field" },
  paid: { label: "Amount paid", word: "the amount paid", kind: "check", ag: "Fill" }, inv: { label: "Invoice number matched in Stripe", word: "an invoice number that matches a paid invoice in Stripe", kind: "check", ag: "Check" },
  contract: { label: "Signed contract", word: "the signed contract", kind: "sign" }, slot: { label: "Call time in the calendar", word: "a call time that is in the calendar", kind: "check", ag: "Fill" },
};
const MISS: Record<string, string> = { plan: "plan not chosen yet", seats: "seats not counted yet", file: "proposal file not added yet", amount: "amount not set yet", close: "close date not set yet", paid: "amount paid not found yet", inv: "invoice not matched yet", contract: "contract not signed yet" };
const amtOf = (d: Deal): number | null => (d.plan ? (PLANS[d.plan] ?? 0) * d.seats : null);
const money = (n: number): string => "$" + n.toLocaleString("en-US");
const dAge = (m: number): string => (m < 60 ? m + " min" : m < 1440 ? Math.round(m / 60) + " h" : m < 2880 ? "Yesterday" : Math.floor(m / 1440) + " d");
const joinW = (a: string[]): string => (a.length < 2 ? a.join("") : a.slice(0, -1).join(", ") + " and " + a[a.length - 1]);
const stripe = (d: Deal): { amt: number; on: string; no: string } => (d.id === "tidewater" ? { amt: 1160, on: "16 Dec", no: "NW-2412-07" } : { amt: amtOf(d) ?? 0, on: d.close ?? "16 Dec", no: "NW-24" + (10 + d.id.length) + "-0" + ((d.clinic.length % 9) + 1) });

interface Row { k: string; label: string; kind: string; ag?: string; met: boolean; val: string; src: string }

export interface ExtraEnv {
  data: SurfaceData;
  appId(): string;
  d(): OutreachData;
  leads(): Lead[];
  age(m: number | null): string;
  peakOf(l: Lead): number;
  act(a: SurfaceAction): void;
  open(t: { kind: string; id?: string }): void;
  changed(): void;
}

export interface ExtraState {
  dcol: string;
  gs: string | null;
  dg: { id: string; to: DealCol } | null;
  dwork: Record<string, boolean>;
  dmsg: { t: string; who: string | null; undo: (() => void) | null }[];
  anyway: string | null;
  why: string;
  fnode: string | null;
  fedge: string | null;
  fchoice: string | null;
  fnote: string;
  calsel: string | null;
}

export interface Extra {
  state: ExtraState;
  deals(): string;
  flow(): string;
  calendar(): string;
  press(a: string, d: Record<string, string>): Promise<boolean>;
}

export function createExtra(e: ExtraEnv): Extra {
  /** An effect whose failure is a result, not a crash. */
  const fire = async (a: string, input: unknown): Promise<boolean> => { try { return ((await e.data.act(a, input)) as { ok?: boolean }).ok !== false; } catch { return false; } };
  const s: ExtraState = { dcol: "closing", gs: null, dg: null, dwork: {}, dmsg: [], anyway: null, why: "", fnode: null, fedge: null, fchoice: null, fnote: "", calsel: null };
  const gates = (): OutreachData["gates"] => e.d().gates;
  const deal = (id: string): Deal | undefined => e.d().deals.find((x) => x.id === id);

  const reqRows = (d: Deal, to: string): Row[] => {
    const g = gates()[to] ?? { req: [], strict: false };
    return g.req.filter((k) => !(g.off && g.off[k])).map((k) => {
      const R0 = REQ[k]!, r: Row = { k, label: R0.label, kind: R0.kind, ...(R0.ag ? { ag: R0.ag } : {}), met: false, val: "", src: "" };
      if (k === "plan") { r.met = !!d.plan; r.val = d.plan ? d.plan + ", " + d.seats + " seats" : ""; r.src = d.file ? "from the proposal" : `chosen by ${castName("jordan")}`; }
      if (k === "seats") { r.met = !!d.seats; r.val = d.seats + " seats"; r.src = "from the demo notes"; }
      if (k === "file") { r.met = d.file; r.val = "Proposal, " + d.clinic + ".pdf"; r.src = "in Files"; }
      if (k === "amount") { r.met = !!d.plan; r.val = d.plan ? money(amtOf(d)!) + " a month" : ""; r.src = "plan times seats"; }
      if (k === "close") { r.met = !!d.close; r.val = d.close ? d.close.replace("Dec", "December") : ""; r.src = "from the proposal"; }
      if (k === "paid") { r.met = !!d.paid; r.val = d.paid ? d.paid.txt ?? money(d.paid.amt) + " paid on " + d.paid.on + ", invoice " + (d.inv?.no ?? "") + ", matched in Stripe" : ""; }
      if (k === "inv") { r.met = !!d.inv; r.val = d.inv ? d.inv.txt ?? "Invoice " + d.inv.no + ", paid, matched in Stripe" : ""; }
      if (k === "contract") { r.met = !!d.contract; r.val = "Contract, " + d.clinic + ".pdf"; r.src = `added by ${castName("jordan")}`; }
      return r;
    });
  };
  const gateMet = (d: Deal, to: string): boolean => reqRows(d, to).every((r) => r.met);
  const missText = (rows: Row[]): string => {
    const m = rows.filter((r) => !r.met).map((r) => r.k);
    if (m.includes("paid") && m.includes("inv")) return ["amount paid and invoice not matched yet"].concat(m.filter((k) => k !== "paid" && k !== "inv").map((k) => MISS[k] ?? k)).join(", ");
    return m.map((k) => MISS[k] ?? k).join(", ");
  };
  const note = (t: string, who: string | null, undo: (() => void) | null): void => { s.dmsg.unshift({ t, who, undo }); s.dmsg = s.dmsg.slice(0, 2); };

  const moveDeal = async (id: string, to: DealCol, text: string, who: string | null, how: "gate" | "anyway" | "back", reason?: string): Promise<void> => {
    const d = deal(id); if (!d || d.col === to) return;
    const from = d.col; d.col = to; d.age = 1;
    note(text, who, () => { d.col = from; void fire("outreach.deal", { id: e.appId(), deal: id, what: "move", to: from }); e.act({ type: "move", deal: id, id, from: to, to: from, how: "back" }); });
    e.changed();
    let ok = true;
    try { ok = ((await e.data.act("outreach.deal", { id: e.appId(), deal: id, what: "move", to, ...(reason ? { reason } : {}) })) as { ok?: boolean }).ok !== false; } catch { ok = false; }
    if (!ok) { d.col = from; s.dmsg.shift(); return; }
    e.act({ type: "move", deal: id, id, from, to, how, ...(reason ? { reason } : {}) });
  };

  /* ---- the sentence of a gate ---- */
  const gateSentence = (c: string, noun: string): string => {
    const g = gates()[c] ?? { req: [], strict: false }, nm = c === "booked" ? "Booked" : DCOLN[c] ?? c;
    if (!g.req.length) return `<div class="gs"><p>${esc(nm)} has no gate, so anything can enter it. <button class="pw" data-act="xask" data-col="${c}">Add a requirement by asking</button></p></div>`;
    const words = g.req.map((k) => `<button class="pw${g.off && g.off[k] ? " off" : ""}" data-act="xreq" data-col="${c}" data-k="${k}">${esc(REQ[k]?.word ?? k)}</button>`);
    return `<div class="gs"><p>To enter ${esc(nm)}, ${noun} needs ${joinW(words)}. ${g.strict ? `<span class="nw"><span class="lk">${LOCK}</span><button class="pw" data-act="xstrict" data-col="${c}">This gate is strict</button>,</span> so nobody can skip it.` : `Anyone may <button class="pw" data-act="xstrict" data-col="${c}">move past it with a reason</button>.`} <button class="pw" data-act="xask" data-col="${c}">Add a requirement by asking</button></p></div>`;
  };

  /* ---- Deals ---- */
  const dealsOf = (c: string): Deal[] => e.d().deals.filter((x) => x.col === c).sort((a, b) => a.age - b.age);
  const gateRow = (d: Deal, r: Row): string => {
    const w = s.dwork[d.id + ":" + r.k];
    const act = r.met ? "" : r.kind === "check" ? `<button class="pw" data-act="xdo" data-id="${esc(d.id)}" data-k="${r.k}">${esc(r.ag ?? "Fill")}</button>` : r.k === "file" || r.k === "contract" ? `<button class="pw" data-act="xdo" data-id="${esc(d.id)}" data-k="${r.k}">Add the file</button>` : "";
    const choice = (k: string, list: string[]): string => `<div class="v">${list.map((v) => `<button class="pw" data-act="xset" data-id="${esc(d.id)}" data-k="${k}" data-v="${esc(v)}">${esc(k === "close" ? v.slice(0) : v)}</button>`).join(", ").replace(/, ([^,]*)$/, " or $1")}<em class="ndy">Needs you</em></div>`;
    let l2: string;
    if (w) l2 = `<div class="v work">${face("otto", 16, "working")}<span>Looking in Stripe</span></div>`;
    else if (r.met) l2 = `<div class="v"><b>${esc(r.val)}</b>${r.src ? `<em>${esc(r.src)}</em>` : ""}</div>`;
    else if (r.k === "plan") l2 = choice("plan", Object.keys(PLANS));
    else if (r.k === "close") l2 = choice("close", ["Fri 19 Dec", "Mon 22 Dec", "Tue 23 Dec"]);
    else l2 = `<div class="v"><span class="mt">${r.kind === "check" ? `${CastName("otto")} can ` + (r.k === "paid" ? "fill this from Stripe" : "check this in Stripe") : "Only a person can add this"}</span>${r.kind === "sign" ? '<em class="ndy">Needs you</em>' : ""}</div>`;
    return `<div class="gr ${r.met ? "met" : w ? "wk" : "ms"}"><span class="gm">${r.met ? CHECK : w ? SPIN : ""}</span><div class="gx"><div class="k"><span>${esc(r.label)}</span>${act}</div>${l2}</div></div>`;
  };
  const gatePanel = (d: Deal): string => {
    const to = s.dg!.to, g = gates()[to] ?? { req: [], strict: false }, rows = reqRows(d, to), all = rows.every((r) => r.met), here = d.col === to;
    const agentMissing = rows.filter((r) => !r.met && r.kind === "check" && !s.dwork[d.id + ":" + r.k]).length;
    const head = here ? `${esc(d.clinic)} entered ${esc(DCOLN[to] ?? to)} with:` : `To enter ${esc(DCOLN[to] ?? to)}, ${esc(d.clinic)} needs:`;
    let foot = "";
    if (!here && all) foot = `<div class="gf ok">${face("otto", 16)}<span>All met.</span><button class="pw" data-act="xgo" data-id="${esc(d.id)}">Move to ${esc(DCOLN[to] ?? to)}</button></div>`;
    else if (!here && g.strict) foot = `<div class="gf"><span class="lk">${LOCK}</span><span>This gate is strict. It cannot be skipped.</span></div>`;
    else if (!here && s.anyway === d.id) foot = `<div class="gf why"><input data-why data-id="${esc(d.id)}" placeholder="Why it can move now" aria-label="Why it can move now" autocomplete="off" value="${esc(s.why)}"><button class="ap-b" data-act="xanyok" data-id="${esc(d.id)}">Move</button><button class="ap-ql" data-act="xanyno">Cancel</button></div>`;
    else if (!here) foot = `<div class="gf"><button class="pw" data-act="xany" data-id="${esc(d.id)}">Move anyway</button></div>`;
    const top = `<div class="gh"><span>${head}</span>${g.strict && !here ? `<span class="lk" title="Strict">${LOCK}</span>` : ""}</div>`;
    const bar = `<div class="gb">${agentMissing > 1 ? `<button class="pw" data-act="xall" data-id="${esc(d.id)}">Let ${castName("otto")} do all of it</button>` : "<span></span>"}${d.lead ? `<button class="pw" data-act="xlead" data-id="${esc(d.id)}">Open the lead</button>` : ""}</div>`;
    return `<div class="gt" data-nodrag>${top}${rows.map((r) => gateRow(d, r)).join("")}${foot}${bar}</div>`;
  };
  const dealCard = (d: Deal): string => {
    const open = s.dg?.id === d.id, next = NEXTD[d.col], amt = amtOf(d);
    let rd = "";
    if (d.col === "won") rd = `<div class="ln">Paid ${esc(d.paid?.on ?? "")}, invoice ${esc(d.inv?.no ?? "")}</div>`;
    else if (next) {
      const rows = reqRows(d, next), n = rows.filter((r) => r.met).length, tot = rows.length;
      const marks = `<span class="rm">${rows.map((r) => `<i class="${r.met ? "on" : ""}"></i>`).join("")}</span>`;
      rd = tot ? `<div class="rd"><div class="r1">${marks}<span class="${n === tot ? "all" : ""}">${n === tot ? "Ready for " + esc(DCOLN[next] ?? next) : n + " of " + tot + " ready for " + esc(DCOLN[next] ?? next)}</span></div>${n < tot ? `<div class="ms">${esc(missText(rows))}</div>` : ""}${open ? "" : `<button class="mv" data-act="dmove" data-id="${esc(d.id)}">Move to ${esc(DCOLN[next] ?? next)}</button>`}</div>` : `<div class="rd"><button class="mv" data-act="dmove" data-id="${esc(d.id)}">Move to ${esc(DCOLN[next] ?? next)}</button></div>`;
    }
    return `<div class="pb-k dk${open ? " open" : ""}" data-deal="${esc(d.id)}" data-col="${d.col}"><div class="nm">${esc(d.clinic)}</div><div class="r2"><span class="who">${esc(d.person)}</span><span class="ago tn">${dAge(d.age)}</span></div><div class="dm"><b class="tn">${amt ? money(amt) : "No plan yet"}</b>${amt ? " a month" : ""}${d.plan ? `<span>${esc(d.plan)}, ${d.seats} seats</span>` : `<span>${d.seats} seats</span>`}</div>${rd}${open ? gatePanel(d) : ""}</div>`;
  };
  const deals = (): string => {
    const ds = e.d().deals, won = ds.filter((d) => d.col === "won"), op = ds.filter((d) => d.col !== "won"), sum = (a: Deal[]): number => a.reduce((t, d) => t + (amtOf(d) ?? 0), 0);
    const sumL = `<div class="fl fl-t"><span><b class="tn">${ds.length}</b> deals</span><span><b class="tn">${money(sum(won))}</b> a month won</span><span><b class="tn">${money(sum(op))}</b> a month in play</span></div>`;
    const hd = `<div class="db-h">${DCOLS.map(([c, n]) => { const g = gates()[c] ?? { req: [], strict: false }, nq = g.req.filter((k) => !(g.off && g.off[k])).length; return `<div class="db-hc${s.dcol === c ? " cur" : ""}"><button class="gn${s.gs === c ? " on" : ""}" data-act="xgs" data-col="${c}" aria-pressed="${s.gs === c}">${esc(n)}</button><span class="ct tn">${dealsOf(c).length}</span><span class="gi">${nq ? (g.strict ? `<span class="lk">${LOCK}</span>` : "") + nq + " needed" : "No gate"}</span></div>`; }).join("")}</div>`;
    const sent = s.gs && s.gs !== "booked" ? gateSentence(s.gs, "a deal") : "";
    const cols = DCOLS.map(([c]) => { const cs = dealsOf(c); return `<div class="pb-c db-c${s.dcol === c ? " cur" : ""}" data-col="${c}"><div class="pb-l" data-sc="dl-${c}">${cs.length ? cs.map(dealCard).join("") : '<div class="pb-e">Nothing here</div>'}</div></div>`; }).join("");
    const msgs = s.dmsg.map((m, i) => `<div class="ap-note"${m.who ? ` data-agent="${esc(m.who)}"` : ""}>${m.who ? face(m.who, 18) : ""}<span>${esc(m.t)}</span>${m.undo ? `<button class="ap-ql" data-act="xdundo" data-i="${i}">Undo</button>` : ""}</div>`).join("");
    return `<div class="pbw dbw">${msgs}${sumL}${hd}${sent}<div class="pb db" data-sc="db">${cols}</div></div>`;
  };

  /* ---- Flow, as an outline ---- */
  const fname = (id: string): string => {
    const n = e.d().flow.nodes.find((x) => x.id === id)!, v = e.d().flow.values;
    return id === "noreply" ? "No reply after " + v["w1"] : id === "n5" ? "No reply after " + v["w2"] : id === "e2" ? String(v["nx"]) : n.name;
  };
  const counts = (): Record<string, number | string> => {
    const L = e.leads(), c = (k: number): number => L.filter((l) => e.peakOf(l) >= k).length, rep = c(1), it = c(2), nr = L.filter((l) => l.step === "Emailed").length, q2 = Math.max(0, rep - it - 6);
    const out: Record<string, number | string> = { ver: L.length, e1: c(0), replied: rep, noreply: nr, interested: it, question: q2, notnow: 6, link: it, otto: q2, spring: 5, booked: c(3), e2: Math.max(0, nr - 4) };
    for (const n of e.d().flow.nodes) if (n.fixed !== undefined) out[n.id] = n.fixed;
    return out;
  };
  const rate = (b: number, a: number): string => { const v = a ? (b / a) * 100 : 0; return (v < 10 ? v.toFixed(1) : String(Math.round(v))) + "%"; };
  const elabel = (a: string, b: string, N: Record<string, number | string>): string => {
    const n = (k: string): number => Number(N[k] ?? 0), k = a + ">" + b, v = e.d().flow.values;
    const m: Record<string, string> = { "found>fit": rate(n("fit"), n("found")), "fit>ver": rate(n("ver"), n("fit")), "ver>e1": rate(n("e1"), n("ver")), "e1>replied": rate(n("replied"), n("e1")), "e1>noreply": rate(n("noreply"), n("e1")), "noreply>bounced": rate(n("bounced"), n("noreply")), "replied>interested": rate(n("interested"), n("replied")), "replied>question": rate(n("question"), n("replied")), "replied>notnow": rate(n("notnow"), n("replied")), "interested>link": "at once", "link>booked": rate(n("booked"), n("link")), "question>otto": "drafts", "notnow>spring": String(v["sp"]), "noreply>e2": String(n("e2")), "e2>n5": "wait", "n5>last": "send", "bounced>removed": "nightly" };
    return m[k] ?? "";
  };
  const HERE = ["noreply", "question", "notnow", "booked", "interested"];
  const fnode = (id: string, N: Record<string, number | string>): string => {
    const c = N[id], amb = id === "e2", on = s.fnode === id;
    const cnt = amb ? "" : `<span class="c tn">${typeof c === "number" ? c.toLocaleString("en-US") : esc(c ?? "")}</span>`;
    return `<button class="fn${HERE.includes(id) ? " here" : ""}${amb ? " amb" : ""}${on ? " on" : ""}" data-act="xnode" data-n="${esc(id)}" aria-pressed="${!!on}"><span class="nm">${esc(fname(id))}</span>${amb ? `<span class="c amb">Version 3, waits for your OK<small>to ${esc(c ?? "")}</small></span>` : cnt}</button>`;
  };
  const rulePanel = (): string => {
    const f = e.d().flow, parts = s.fedge ? f.rules[s.fedge] : undefined; if (!s.fedge || !parts) return "";
    const [a, b] = s.fedge.split(">") as [string, string];
    const txt = parts.map((p) => (typeof p === "string" ? esc(p) : `<button class="pw${s.fchoice === p.k ? " sel" : ""}" data-act="xfw" data-k="${p.k}" aria-expanded="${s.fchoice === p.k}">${esc(f.values[p.k] ?? "")}</button>`)).join("");
    const ch = s.fchoice ? `<div class="fw-ch">${(f.options[s.fchoice] ?? []).map((v) => `<button class="pw${f.values[s.fchoice!] === v ? " sel" : ""}" data-act="xfc" data-v="${esc(v)}" aria-pressed="${f.values[s.fchoice!] === v}">${esc(v)}</button>`).join("")}</div>` : "";
    return `<div data-closes='[data-act="xedge"][data-e="${esc(s.fedge ?? "")}"]' class="fw-p rule"><div class="k">From ${esc(fname(a))} to ${esc(fname(b))}</div><p>${txt}</p>${ch}${s.fnote ? `<div class="n">${esc(s.fnote)}</div>` : ""}</div>`;
  };
  const nodePool = (id: string): Lead[] => {
    const L = e.leads(), pk = (k: number): Lead[] => L.filter((l) => e.peakOf(l) >= k), st = (v: string): Lead[] => L.filter((l) => l.step === v);
    const m: Record<string, Lead[]> = { ver: L, e1: pk(0), replied: pk(1), noreply: st("Emailed"), interested: pk(2), link: pk(2), booked: st("Booked").filter((l) => !l.held), question: st("Replied"), otto: st("Replied"), notnow: st("Not now"), spring: st("Not now") };
    return m[id] ?? [];
  };
  const nodePanel = (): string => {
    const id = s.fnode; if (!id) return "";
    const N = counts(), n = N[id], pool = nodePool(id), nm = fname(id), say = e.d().flow.nodes.find((x) => x.id === id)?.say;
    if (say) return `<div data-closes='[data-act="xnode"][data-n="${esc(id)}"]' class="fw-p"><div class="k">${esc(nm)}</div><p>${esc(say)}${id === "e2" ? ' <button class="pw" data-act="xv3">Look at version 3</button>' : ""}</p></div>`;
    const cnt = typeof n === "number" ? n : pool.length, shown = pool.slice(0, Math.min(cnt, 7)), more = cnt - shown.length;
    const rows = shown.map((l) => `<button class="fr" data-act="row" data-id="${esc(l.id)}"><span class="c">${esc(l.clinic)}</span><span class="d">${esc(l.person)}</span><span class="r tn">${e.age(l.touch)}</span></button>`).join("");
    return `<div data-closes='[data-act="xnode"][data-n="${esc(id)}"]' class="fw-p"><div class="k">${esc(nm)}</div><p><b class="tn">${cnt.toLocaleString("en-US")}</b> ${id === "noreply" ? "are waiting for a reply." : id === "ver" ? "are in Leads." : "have been here."}</p><div class="fw-l">${rows}</div>${more > 0 ? `<button class="pw mr" data-act="tab" data-k="leads">${more.toLocaleString("en-US")} more, in Leads</button>` : ""}</div>`;
  };
  const flow = (): string => {
    const N = counts(), f = e.d().flow;
    if (!f.nodes.length) return `<div class="fw"><div class="fw-sc"><div class="fw-t"><p>The steps of this campaign are not drawn yet.</p></div></div></div>`;
    const kids: Record<string, string[]> = {}; f.edges.forEach(([a, b]) => { (kids[a] = kids[a] ?? []).push(b); });
    let h = "";
    const walk = (id: string, depth: number, from: string): void => {
      const ee = from ? from + ">" + id : "";
      h += `<div class="orow" style="--d:${depth}">${from ? `<button class="oe${s.fedge === ee ? " on" : ""}" data-act="xedge" data-e="${esc(ee)}" aria-pressed="${s.fedge === ee}">${esc(elabel(from, id, N))}</button>` : '<span class="oe"></span>'}${fnode(id, N)}</div>`;
      if (s.fedge && s.fedge === ee) h += `<div class="oph" style="--d:${depth}">${rulePanel()}</div>`;
      if (s.fnode === id && !s.fedge) h += `<div class="oph" style="--d:${depth}">${nodePanel()}</div>`;
      (kids[id] ?? []).forEach((k) => walk(k, depth + 1, id));
    };
    walk("found", 0, "");
    const top = `<div class="fw-t"><p><b class="tn">${N["noreply"]}</b> are waiting for a reply. One step waits for you: <button class="pw amb" data-act="xnode" data-n="e2">Email 2, version 3</button>.</p></div>`;
    return `<div class="fw"><div class="fw-sc" data-sc="fw">${top}<div class="fw-o" style="display:block">${h}</div>
      <div class="fw-f" data-agent="mira">${face("mira", 20)}<span>${CastName("mira")} drew this.</span><span class="lg">Ink edge: leads are here now. Amber: waits for you.</span></div></div></div>`;
  };

  /* ---- Calendar ---- */
  const calCalls = (): { d: number; t: string; id: string; txt: string }[] => e.leads().filter((l) => l.step === "Booked" && l.slot).flatMap((l) => { const m = /^(\w+) (\d+) Dec, (\d\d:\d\d)$/.exec(l.slot ?? ""); return m ? [{ d: Number(m[2]), t: m[3]!, id: l.id, txt: l.clinic }] : []; });
  const calendar = (): string => {
    const cal = e.d().calendar;
    const entries = (day: number): { t: string; k: string; txt: string; sub?: string; id?: string }[] => {
      const dn = cal.days.find((x) => x.d === day);
      const a: { t: string; k: string; txt: string; sub?: string; id?: string }[] = [];
      if (cal.sent[day]) a.push({ t: "", k: "sent", txt: cal.sent[day] + " sent" });
      if (cal.huddles.includes(day)) a.push({ t: "09:00", k: "huddle", txt: "Huddle" });
      calCalls().filter((c) => c.d === day).forEach((c) => a.push({ t: c.t, k: "call", txt: c.txt, id: c.id }));
      if (day === 16) a.push({ t: "10:00", k: "send", txt: "Send, version 3", sub: "Waits for your OK" });
      if (dn && ["Mon", "Tue", "Wed", "Thu", "Fri"].includes(dn.n)) a.push({ t: "17:00", k: "report", txt: "Report" });
      const rk = (x: { t: string; k: string }): string => (x.t || "00:00") + (x.k === "call" ? "0" : "1");
      return a.sort((x, y) => (rk(x) < rk(y) ? -1 : 1));
    };
    const say = (key: string): string => {
      const [k, d] = key.split("-"), dn = cal.days.find((x) => x.d === Number(d)); if (!dn) return "";
      const day = dn.n + " " + d + " Dec";
      if (k === "send") return `Version 3 goes to 120 dental clinics on ${esc(day)} at 10:00. It waits for your OK. <button class="pw" data-act="xv3">Look at version 3</button>`;
      if (k === "report") return `${castName("mira")} sends you the daily report at 17:00 on ${esc(day)}.`;
      if (k === "huddle") return `The team huddles at 09:00 on ${esc(day)}. ${CastName("mira")} writes the notes.`;
      if (k === "sent") return `${cal.sent[Number(d)]} emails went out on ${esc(day)}, at most 40 an inbox.`;
      return "";
    };
    const cell = (x: { t: string; k: string; txt: string; sub?: string; id?: string }, d: number): string => {
      const tm = x.t ? `<span class="tm tn">${x.t}</span>` : "", key = x.k + "-" + d;
      if (x.k === "call") return `<button class="ce call" data-act="xcal" data-id="${esc(x.id ?? "")}">${tm}<span class="tx">${esc(x.txt)}</span></button>`;
      return `<button class="ce ${x.k}${s.calsel === key ? " sel" : ""}" data-act="xcal" data-key="${key}" aria-pressed="${s.calsel === key}">${tm}<span class="tx">${esc(x.txt)}${x.sub ? `<small>${esc(x.sub)}</small>` : ""}</span></button>`;
    };
    const wk = (w: number): string => `<div class="cl-w"><div class="cl-wl">${w ? "Next week" : "This week"}</div><div class="cl-g">${cal.days.filter((x) => x.w === w).map((x) => `<div class="cl-d${x.d === cal.today ? " td" : ""}${x.d < cal.today ? " past" : ""}${["Sat", "Sun"].includes(x.n) ? " we" : ""}"><div class="dh"><span class="dn">${x.n}</span><span class="dd tn">${x.d}${x.d === 8 || x.d === 15 ? " Dec" : ""}</span></div><div class="es">${entries(x.d).map((y) => cell(y, x.d)).join("")}</div></div>`).join("")}</div></div>`;
    return `<div class="cl">${s.calsel ? `<div class="cl-n">${say(s.calsel)}</div>` : ""}<div class="cl-sc" data-sc="cl">${wk(0)}${wk(1)}</div></div>`;
  };

  /* ---- presses ---- */
  const fill = async (d: Deal, k: string): Promise<void> => {
    s.dwork[d.id + ":" + k] = true; e.changed();
    let value = "";
    try { value = ((await e.data.act("outreach.deal", { id: e.appId(), deal: d.id, what: "fill", key: k })) as { value?: string }).value ?? ""; } catch { value = "no"; }
    delete s.dwork[d.id + ":" + k];
    const st = stripe(d);
    if (k === "paid" && value !== "no") d.paid = { amt: st.amt, on: st.on, txt: money(st.amt) + " paid on " + st.on + ", invoice " + st.no + ", matched in Stripe" };
    if (k === "inv" && value !== "no") d.inv = { no: st.no, txt: "Invoice " + st.no + ", " + money(st.amt) + " paid on " + st.on + ", matched in Stripe" };
  };
  const tryGo = async (d: Deal, to: DealCol): Promise<void> => {
    if (gateMet(d, to)) { await moveDeal(d.id, to, `${d.clinic} moved to ${DCOLN[to]}.`, "otto", "gate"); s.dg = null; }
    else s.dg = { id: d.id, to };
  };
  const press = async (a: string, d: Record<string, string>): Promise<boolean> => {
    const id = d["id"] ?? "", k = d["k"] ?? "", col = d["col"] ?? "";
    switch (a) {
      case "xgs": s.gs = s.gs === col ? null : col; s.dcol = col; break;
      case "xreq": { const g = gates()[col]; if (g) { g.off = g.off ?? {}; g.off[k] = !g.off[k]; void fire("outreach.gate", { id: e.appId(), col, req: g.req.filter((x) => !g.off![x]) }); } break; }
      case "xstrict": { const g = gates()[col]; if (g) { g.strict = !g.strict; void fire("outreach.gate", { id: e.appId(), col, strict: g.strict }); } break; }
      case "xask": e.act({ type: "change", text: "Add a requirement to " + (DCOLN[col] ?? col), app: e.appId() }); return true;
      case "dmove": { const dl = deal(id); if (dl && NEXTD[dl.col]) await tryGo(dl, NEXTD[dl.col]!); break; }
      case "xgo": { const dl = deal(id); if (dl && s.dg) { await moveDeal(id, s.dg.to, `${dl.clinic} moved to ${DCOLN[s.dg.to]}.`, "otto", "gate"); s.dg = null; } break; }
      case "xdo": { const dl = deal(id); if (!dl) break; if (k === "paid" || k === "inv") { await fill(dl, k); const to = s.dg?.to; if (to && gateMet(dl, to) && dl.col !== to) { await moveDeal(dl.id, to, `${dl.clinic} moved to ${DCOLN[to]}. ${CastName("otto")} matched the invoice in Stripe.`, "otto", "gate"); s.dg = null; } } else if (k === "file") dl.file = true; else if (k === "contract") dl.contract = true; break; }
      case "xall": { const dl = deal(id), to = s.dg?.to; if (!dl || !to) break; for (const r of reqRows(dl, to)) if (!r.met && r.kind === "check") await fill(dl, r.k); if (gateMet(dl, to) && dl.col !== to) { await moveDeal(dl.id, to, `${dl.clinic} moved to ${DCOLN[to]}. ${CastName("otto")} matched the invoice in Stripe.`, "otto", "gate"); s.dg = null; } break; }
      case "xset": { const dl = deal(id); if (!dl) break; if (k === "plan") dl.plan = (d["v"] ?? "Team") as Deal["plan"]; if (k === "close") dl.close = (d["v"] ?? "").slice(4); void fire("outreach.deal", { id: e.appId(), deal: id, what: "set", key: k, value: d["v"] ?? "" }); break; }
      case "xany": s.anyway = id; s.why = ""; break;
      case "xanyno": s.anyway = null; break;
      case "xanyok": { const dl = deal(id), to = s.dg?.to; if (!dl || !to || !s.why.trim() || gates()[to]?.strict) break; const reason = s.why.trim(); await moveDeal(id, to, `Moved past the gate by ${castName("jordan")}: ${reason}`, null, "anyway", reason); s.anyway = null; s.dg = null; break; }
      case "xdundo": { const m = s.dmsg[Number(d["i"])]; if (m?.undo) { m.undo(); s.dmsg.splice(Number(d["i"]), 1); } break; }
      case "xlead": e.open({ kind: "lead", id }); return true;
      case "xnode": s.fnode = s.fnode === d["n"] && !s.fedge ? null : (d["n"] ?? null); s.fedge = null; s.fchoice = null; break;
      case "xedge": s.fedge = s.fedge === d["e"] ? null : (d["e"] ?? null); s.fnode = null; s.fchoice = null; s.fnote = ""; break;
      case "xfw": s.fchoice = s.fchoice === k ? null : k; break;
      case "xfc": { const f = e.d().flow, key = s.fchoice; if (!key) break; f.values[key] = d["v"] ?? ""; s.fchoice = null; s.fnote = `${CastName("mira")} changed the rule to ` + (d["v"] ?? "") + ". It applies from the next send."; void fire("outreach.flow", { id: e.appId(), key, value: d["v"] ?? "" }); e.act({ type: "change", text: "Flow: " + key + " is now " + (d["v"] ?? ""), app: e.appId() }); break; }
      case "xv3": e.open({ kind: "tool", id: "files" }); return true;
      case "xcal": if (d["id"]) { e.open({ kind: "lead", id: d["id"] }); return true; } s.calsel = s.calsel === d["key"] ? null : (d["key"] ?? null); break;
      default: return false;
    }
    e.changed();
    return true;
  };
  return { state: s, deals, flow, calendar, press };
}
