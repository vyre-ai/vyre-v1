// The Vault page as markup: a state in, a string out. Every value from data goes through esc().
// A secret's value is never an input here: an item carries names, hosts, rules and the server's own masked hint.
import { leftoverCard } from "./leftovers.ts";
import type { Leftover } from "./leftovers.ts";
import { editFacts, type Editing } from "./edit.ts";
import { exportCard, exportOne, type Exporting } from "./export.ts";
import { whoName } from "../../../../lib/who.ts";
import { keyWhoHtml, type KeyWho, type MayShare } from "../key-who.ts";
import { castName } from '../cast.ts';
import type { Allow, Holder, Page, SiteRule, VItem } from "./queries.ts";
import { esc } from "../esc.ts";
import { suggestHost } from "./host.ts";
import { faceSvg } from "../faces/draw.ts";
import { deleteFacts, secretFacts, type Secrets } from "./secret.ts";
import { askRows } from "./asks.ts";
import { historyFacts } from "./history.ts";
import { envLines } from "./envlines.ts";
import type { Past } from "./queries.ts";
import type { Asks } from "./asks.ts";
import { homeWords } from "../../../../client/src/computer-words.ts";


const P = (d: string, w = 1.6) => `<svg class="ic" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const I = {
  chev: P('<path d="M6.5 4.5L10 8l-3.5 3.5"/>'), check: P('<path d="M3.5 8.4l2.9 2.9 6-6.6"/>'), plus: P('<path d="M8 3v10M3 8h10"/>'), minus: P('<path d="M3.5 8h9"/>'),
  key: P('<circle cx="5.5" cy="10.5" r="2.8"/><path d="M7.5 8.5L13 3M11 5l1.6 1.6"/>'), lock: P('<rect x="3.5" y="7" width="9" height="6.5" rx="1.8"/><path d="M5.5 7V5.3a2.5 2.5 0 015 0V7"/>'),
  card: P('<rect x="2" y="3.5" width="12" height="9" rx="2"/><path d="M2 6.8h12M4.5 10h2.5"/>'),
  goal: P('<circle cx="8" cy="8" r="5.5"/><circle cx="8" cy="8" r="2"/>'),
  site: P('<circle cx="8" cy="8" r="5.5"/><path d="M2.5 8h11M8 2.5c1.8 1.9 1.8 9.1 0 11M8 2.5c-1.8 1.9-1.8 9.1 0 11"/>'), text: P('<path d="M3 4.5h10M3 8h10M3 11.5h6"/>'),
  app: P('<rect x="3" y="3" width="4.5" height="4.5" rx="1.2"/><rect x="8.5" y="3" width="4.5" height="4.5" rx="1.2"/><rect x="3" y="8.5" width="4.5" height="4.5" rx="1.2"/><rect x="8.5" y="8.5" width="4.5" height="4.5" rx="1.2"/>'),
  login: P('<rect x="3" y="3" width="10" height="10" rx="2.4"/><circle cx="8" cy="7" r="1.5"/><path d="M5.2 11c.5-1.3 1.5-1.9 2.8-1.9s2.3.6 2.8 1.9"/>'),
};
const GI: Record<string, string> = { key: I.key, login: I.login, signin: I.lock, plain: I.text };

/* ---------- what a pasted thing is (runs here; the value stays in the page's closure, never in the markup) ---------- */
export type Cls =
  | { t: "env"; items: { name: string; label: string; where: string }[] }
  | { t: "local"; addr: string }
  | { t: "key"; who: string }
  | { t: "login"; host: string; suggest?: string | undefined }
  | { t: "url"; host: string; app: string }
  | { t: "find"; q: string }
  | { t: "none" };

const HOSTS: Record<string, string> = { "instantly.ai": "Instantly", "findymail.com": "Findymail", "apollo.io": "Apollo", "calendly.com": "Calendly", "premiuminboxes.com": "Premium Inboxes", "stripe.com": "Stripe", "slack.com": "Slack" };
const hostOf = (v: string) => { const m = v.match(/(?:https?:\/\/)?(?:[\w-]+\.)*([\w-]+\.[a-z]{2,})(?:[/:?#\s]|$)/i); return m ? m[1]!.toLowerCase() : ""; };
const nice = (h: string) => HOSTS[h] || (h ? h.split(".")[0]!.replace(/^./, (c) => c.toUpperCase()) : "");
const KEYSHAPES: [RegExp, string][] = [[/^sk-ant-/, "Anthropic"], [/^sk-or-/, "OpenRouter"], [/^sk-/, "OpenAI"], [/^AIza/, "Gemini"], [/^xai-/, "xAI"]];
const ENVAPPS: [RegExp, string][] = [[/^inst_/, "Instantly"], [/^fm_/, "Findymail"], [/^apo_/, "Apollo"], [/^sk_live_|^rk_live_/, "Stripe"], [/^xox[bp]-/, "Slack"]];
const AN: Record<string, string> = { Anthropic: "an", OpenAI: "an", xAI: "an", OpenRouter: "an", Gemini: "a" };
const keyWho = (v: string) => KEYSHAPES.find((s) => s[0].test(v))?.[1] ?? "";

export function parseEnv(v: string): { name: string; label: string; where: string }[] {
  const out: { name: string; label: string; where: string }[] = [];
  for (const l of envLines(v)) {
    const m = l.match(/^(?:export\s+)?([A-Za-z][A-Za-z0-9_]*)\s*=\s*["']?(.*?)["']?$/); if (!m) continue;
    const name = m[1]!, val = m[2]!, ai = keyWho(val), ap = ENVAPPS.find((s) => s[0].test(val));
    const who = ai || ap?.[1];
    out.push({ name, label: who ? who + " key" : "A secret named " + name, where: "Only yours, kept by name" });
  }
  return out;
}
export function classify(raw: string): Cls | null {
  const v = raw.trim(); if (!v) return null;
  if (/\n/.test(v) || /^(export\s+)?[A-Z][A-Z0-9_]{2,}\s*=/.test(v)) { const items = parseEnv(v); if (items.length) return { t: "env", items }; }
  if (/^(https?:\/\/)?(localhost|127\.0\.0\.1|[\w-]+\.local)(:\d+)?(\/\S*)?$/i.test(v)) return { t: "local", addr: v.replace(/^https?:\/\//, "").replace(/\/.*$/, "") };
  if (/^(sk-|AIza|xai-)[\w•-]{5,}/.test(v) || (/^[\w-]{24,}$/.test(v) && !/\./.test(v))) return { t: "key", who: keyWho(v) };
  if (/@/.test(v) || (/\s/.test(v) && hostOf(v)) || /[^/\s]:[^/\s]/.test(v.replace(/^https?:\/\//, ""))) { const h = hostOf(v.replace(/[\w.+-]+@[\w.-]+\.[a-z]+/i, " ")) || hostOf(v); return { t: "login", host: h || "this site", suggest: suggestHost(v) }; }
  if (/^(https?:\/\/)?[\w-]+(\.[\w-]+)+(\/\S*)?$/i.test(v)) { const h = hostOf(v); return { t: "url", host: h, app: nice(h) }; }
  return v.length > 1 ? { t: "find", q: v } : { t: "none" };
}
export { nice };

/* ---------- state ---------- */
export interface View {
  /** The first read did not come back: the page says so and offers to read again. */
  failed?: boolean;
  secrets: Secrets;
  asks: Asks;
  /** Read histories by item id; null is one that did not load. `now` is the kernel clock. */
  past: Record<string, Past[] | null>;
  now: number;
  gone: { id: string; name: string } | null;
  leftovers: Leftover[];
  wiping: boolean;
  page: Page;
  cls: Cls | null;
  open: Record<string, boolean>;
  menu: string | null;
  mode: "use" | "kind";
  filter: string | null;
  forId: string | null;
  added: string | null;
  saved: boolean;
  envDone: boolean;
  gen: boolean;
  picked: Record<string, boolean>;
  ask: Exporting | null;
  edit: Record<string, Editing>;
  /** what this device can do for the page */
  can: { pick: boolean; copy: boolean };
  renewed: boolean;
  siteNote: Record<string, string>;
  provHint: boolean;
  /** Who a pasted AI key may be for, and what the person said */
  may: MayShare;
  who: KeyWho | null;
  /** The person pressed Allow for the suggested host */
  hostOk: boolean;
  msg: string | null;
  /** msg is about a save: the card stays under it */
  unsaved: boolean;
}

const AGENT_ROLE = (h: Holder) => h.note;
const andList = (a: string[]) => (a.length < 2 ? a.join("") : a.slice(0, -1).join(", ") + " and " + a[a.length - 1]);
const agentsOf = (v: View) => v.page.holders.filter((h) => h.kind === "agent");

export function face(h: Holder, s = 22): string {
  if (h.kind === "agent") return `<span class="v2-faces" role="img" aria-label="${esc(h.name)}" data-agent="${esc(h.id)}" style="width:${s}px;height:${s}px">${faceSvg(h.id, s)}</span>`;
  if (h.kind === "person") return `<span class="vf vfp" style="--s:${s}px"><span class="vi" aria-hidden="true">${esc(h.name.charAt(0))}</span></span>`;
  const g = h.kind === "goal" ? I.goal : h.kind === "app" ? I.app : I.site;
  return `<span class="vt-gl" style="width:${s}px;height:${s}px">${g}</span>`;
}
const bar = (pct: number, warn?: boolean, agent?: string) => `<span class="vt-bar${warn ? " warn" : ""}${agent ? " ag" : ""}"${agent ? ` data-agent="${esc(agent)}"` : ""}><i style="width:${pct}%"></i></span>`;
const faces = (ws: Holder[]) => `<span class="vt-faces">${ws.slice(0, 4).map((w) => face(w, 22)).join("")}${ws.length > 4 ? `<span class="vt-more-n">+${ws.length - 4}</span>` : ""}</span>`;
const btn = (a: string, t: string, extra = "", cls = "") => `<button class="vt-btn${cls ? " " + cls : ""}" data-a="${a}"${extra}>${t}</button>`;
const word = (a: string, t: string, extra = "") => `<button class="vt-word" data-a="${a}"${extra}>${esc(t)}</button>`;
const data = (k: string, v: string) => ` data-${k}="${esc(v)}"`;

/** The server's own mask, drawn only when it is bullets with a few visible characters at the ends; anything else becomes dots */
export function maskOnly(h: string | undefined): string {
  const m = (h || "").match(/^([\w-]{0,10})(•{4,})([\w-]{0,4})$/);
  return m ? h! : "••••••••••••••••";
}

/* ---------- what an item may do ---------- */
export const allowLine = (a: Allow) => `${a.methods.length ? a.methods.join(" or ") : "Any method"} ${a.path || "on any path"}`;
function allowFacts(it: VItem): string {
  let out = "";
  if (it.allow) out += `<div class="vt-fact"><span class="k">May be used for</span><div class="v vt-allow">${it.allow.length ? it.allow.map((a) => `<span class="vt-code">${esc(allowLine(a))}</span>`).join("") : "<span>Anything on its hosts</span>"}</div></div>`;
  if (it.hosts) out += `<div class="vt-fact"><span class="k">Only reaches</span><div class="v vt-allow">${it.hosts.length ? it.hosts.map((h) => `<span class="vt-code">${esc(h)}</span>`).join("") : "<span>Any host</span>"}</div></div>`;
  return out;
}

/* ---------- find ---------- */
const STOP = new Set(["the", "a", "an", "of", "for", "to", "is", "uses", "use", "used", "my", "that", "which", "what", "does", "it", "in", "and", "with", "me", "find", "where", "who"]);
export function search(items: VItem[], q: string): VItem[] {
  const ws = (q.toLowerCase().match(/[a-z0-9]+/g) || []).filter((w) => !STOP.has(w) && w.length > 1); if (!ws.length) return [];
  const need = Math.max(1, Math.ceil(ws.length / 2));
  return items.map((it) => {
    const nm = it.name.toLowerCase(), hay = [it.name, it.short, it.what, it.forThere, it.note, it.site, it.uses.map((u) => u.name).join(" "), it.who.map((w) => w.name).join(" ")].join(" ").toLowerCase();
    let hit = 0, sc = 0; for (const w of ws) { if (nm.includes(w)) { hit++; sc += 3; } else if (hay.includes(w)) { hit++; sc += 1; } }
    return { it, hit, sc };
  }).filter((x) => x.hit >= need).sort((a, b) => b.sc - a.sc).slice(0, 3).map((x) => x.it);
}

/* ---------- the answer to what was pasted ---------- */
const got = (title: string, sub: string, right: string, rest = "") => `<div class="vt-got"><div class="vt-got-h"><div class="vt-got-t"><b>${title}</b><span>${sub}</span></div>${right}</div>${rest}</div>`;
const okMark = (t: string) => `<span class="vt-ok">${I.check}${t}</span>`;

/** A save that failed says why above its card, so the same press can be made again. */
function result(v: View): string {
  if (v.msg && v.unsaved && v.cls) return `<p class="vt-note" role="status">${esc(v.msg)}</p>` + answer({ ...v, msg: null });
  return answer(v);
}
function answer(v: View): string {
  const c = v.cls;
  if (v.msg) return got(esc(v.msg), "", btn("clear", "Clear", "", "plain"));
  if (!c) {
    if (!v.provHint) return "";
    const names = ["Anthropic", "OpenAI", "Gemini", "xAI", "OpenRouter"];
    return `<p class="vt-hint">Vyre reads keys from ${names.map((n, i, a) => `<button class="vt-word" data-a="sample" data-w="${n}">${n}</button>${i < a.length - 2 ? ", " : i === a.length - 2 ? " and " : ""}`).join("")}, and <button class="vt-word" data-a="sample" data-w="local">a model on ${homeWords().this}</button> by its address.</p>`;
  }
  if (c.t === "find") {
    const m = search(v.page.items, c.q);
    return got(m.length ? (m.length === 1 ? "One match" : m.length + " matches") : "Nothing matches", m.length ? "Best match first." : "Try the name of an app or a site, or what it is for.", btn("clear", "Clear", "", "plain"), m.length ? `<div class="vt-list" style="margin-top:12px">${m.map((i) => itemRow(v, i, null, false)).join("")}</div>` : "");
  }
  if (c.t === "env") {
    if (v.envDone) return got(`Added ${c.items.length} to the Vault`, "Each one is stored here and never shown to a model.", okMark("Locked"));
    return got(c.items.length === 1 ? "1 key found" : `${c.items.length} keys found`, "They are kept together, in your own folder.", btn("addenv", `Add ${c.items.length} to the Vault`, "", "pri"),
      `<div class="vt-who">${c.items.map((x) => `<div class="vt-pick" style="cursor:default"><span class="nm">${esc(x.label)}<small class="vt-dim" style="font-size:13px;margin-left:8px">${esc(x.name)}</small></span><span class="vt-where">${esc(x.where)}</span></div>`).join("")}</div>`);
  }
  if (c.t === "local") {
    if (v.added) return got("Added to AI accounts", `Agents can use the model at ${esc(c.addr)}.`, btn("aiopen", "Open AI accounts"));
    return got(`A model on ${homeWords().this} at ${esc(c.addr)}`, "No key needed. Nothing leaves this computer.", btn("addkey", "Add it to AI accounts", data("w", "local") + data("addr", c.addr), "pri"));
  }
  if (c.t === "key") {
    if (v.added) return got("Added to AI accounts", `The ${esc(v.added)} key is stored here. It never reaches a model.`, btn("aiopen", "Open AI accounts"));
    if (!c.who) return got("Vyre does not know this key yet", "Check that it is whole, or name the app it belongs to.", btn("clear", "Clear", "", "plain"));
    return got(`This is ${AN[c.who]} ${esc(c.who)} key`, "It becomes an AI account. Vyre keeps the value and never shows it to a model.", btn("addkey", "Add it to AI accounts", data("w", c.who), "pri"), keyWhoHtml(v.may, v.who, "keywho"));
  }
  if (c.t === "url") return got(esc(c.app), `Sign in once and ${castName("mira")} learns it.`, btn("learn", "Sign in and learn", data("w", c.app), "pri"));
  if (c.t === "login") {
    if (v.saved) return got("Saved", `The login for ${esc(c.host)} is saved.`, okMark("Locked"));
    const sel = agentsOf(v);
    return got(`A login for ${esc(c.host)}`, v.gen ? "Made a strong password, 20 characters. It is saved with the login and never shown to a model." : `Need a password? ${word("gen", "Generate one")}. Who may use it?`, "",
      `${c.suggest ? `<p class="vt-hint">Only allow it to reach <b>${esc(c.suggest)}</b>? <button class="vt-word" data-a="allowhost" aria-pressed="${v.hostOk}">${v.hostOk ? "Allowed. Press to undo" : "Allow this host"}</button></p>` : ""}<div class="vt-who">${sel.map((a) => `<button class="vt-pick${v.picked[a.id] ? " on" : ""}" data-a="pick" data-k="${esc(a.id)}" aria-pressed="${!!v.picked[a.id]}">${face(a, 24)}<span class="nm">${esc(a.name)}<small class="vt-dim" style="font-size:13px;margin-left:6px">${esc(AGENT_ROLE(a))}</small></span><i class="tk">${I.check}</i></button>`).join("")}</div>
      <div class="vt-acts">${btn("clear", "Cancel", "", "plain")}${btn("savelogin", "Save login", data("h", c.host), "pri")}</div>`);
  }
  return got("Vyre cannot tell what this is", "Paste a key, an address, or a login with its site.", btn("clear", "Clear", "", "plain"));
}


/* ---------- an item ---------- */
const alsoOf = (it: VItem, ctx: string | null) => it.uses.filter((u) => u.id !== (ctx || it.group));
const nextText = (v: View, it: VItem) => (it.warn ? (v.renewed ? "Renewal asked for" : it.next) : it.next);

function itemRow(v: View, it: VItem, ctx: string | null, forMode: boolean): string {
  const open = !!v.open[it.id] && !it.account, also = alsoOf(it, ctx), alsoT = also.length ? "Also used by " + andList(also.map((u) => u.name)) : "";
  const warn = it.warn && !v.renewed;
  let line3 = "";
  if (forMode) line3 = `<span class="vt-l3">${alsoT ? esc(alsoT) + (warn ? "." : ". ") : ""}${warn ? "" : esc(nextText(v, it)) + "."}</span>`;
  else if (alsoT) line3 = `<span class="vt-l3">${esc(alsoT)}</span>`;
  if (it.retype) line3 = `<span class="vt-l3">The saved address had a key in it. Make a new key, then enter the address and key again.</span>`;
  const st = it.warn ? (v.renewed ? "" : `<span class="st a">${esc(it.status)}</span>`) : it.status ? `<span class="st">${esc(it.status)}</span>` : '<span class="st"></span>';
  const right = it.account ? `<span class="vt-faces">${it.who.slice(0, 3).map((w) => face(w, 22)).join("")}</span><span class="vt-gauge">${bar(it.account.pct, it.account.pct > 80)}<span class="n">${esc(it.account.right)}</span></span>` : `${faces(it.who)}${st}${forMode && warn ? `<button class="vt-word" data-a="renew" data-id="${esc(it.id)}">Renew</button>` : ""}`;
  const main = `<div class="vt-main" role="button" tabindex="0" data-a="${it.account ? "ai" : "toggle"}" data-id="${esc(it.id)}"${it.account ? "" : ` aria-expanded="${open}"`}><span class="vt-gi">${it.account ? I.key : GI[it.kind]}</span><span class="vt-t"><b>${esc(it.name)}</b><span>${esc(forMode ? it.forThere || it.short : it.short)}</span>${line3}</span><span class="vt-r">${right}<span class="vt-chev">${I.chev}</span></span></div>`;
  return `<div class="vt-row${open ? " open" : ""}" data-row="${esc(it.id)}">${main}${open ? itemMore(v, it) : ""}</div>`;
}

function whoBlock(v: View, it: VItem): string {
  const have = it.who, left = v.page.holders.filter((h) => !have.some((w) => w.id === h.id)), open = v.menu === it.id;
  return `<div class="vt-fact"><span class="k">Who can use it</span><div class="vt-who2">
    ${have.map((w) => `<div class="vt-w">${face(w, 24)}<span class="nm">${esc(w.name)}<small>${esc(w.note)}</small></span><button class="vt-btn plain sm" data-a="rm" data-id="${esc(it.id)}" data-w="${esc(w.id)}">Remove</button></div>`).join("") || '<div class="vt-w"><span class="nm vt-dim">Nobody yet</span></div>'}
    ${it.kind === "login" ? '<p class="vt-note">A person who can use this can fill it in their own browser, and that page then gets the password.</p>' : ""}
    <div class="vt-add"><button class="vt-link" data-a="addmenu" data-id="${esc(it.id)}" aria-expanded="${open}" style="padding-left:0">${open ? "Close" : "Add"}</button></div>
    ${open ? `<div class="vt-menu" data-closes='[data-a="addmenu"][aria-expanded="true"]'>${left.map((w) => `<button class="vt-mi" data-a="add" data-id="${esc(it.id)}" data-w="${esc(w.id)}">${face(w, 20)}<span>${esc(w.name)}</span></button>`).join("") || '<span class="vt-mi vt-dim">Everyone has it</span>'}</div>` : ""}</div></div>`;
}

function siteLine(v: View, it: VItem, r: SiteRule): string {
  const N = esc(r.agent.name), site = esc(it.site || ""), wp = `<button class="vt-word" data-a="siteplace" data-id="${esc(it.id)}" data-k="${esc(r.agent.id)}">${r.place === "own" ? "its own browser" : "your Chrome"}</button>`;
  const rp = (t: string) => `<button class="vt-word" data-a="siteright" data-id="${esc(it.id)}" data-k="${esc(r.agent.id)}">${t}</button>`;
  const s = r.right === "act" ? `${N} may ${rp("act")} on ${site} in ${wp}.` : r.right === "read" ? `${N} may only ${rp("read")} ${site} in ${wp}.` : `${N} has ${rp("no access")} to ${site}.`;
  const note = v.siteNote[it.id + r.agent.id];
  return `<div class="vt-site"><p>${s}</p>${note ? `<span class="vt-sn">${esc(note)}</span>` : ""}</div>`;
}
export function siteNote(it: VItem, agent: Holder, prev: SiteRule, next: SiteRule): string {
  const N = agent.name, site = it.site || "";
  if (next.right !== prev.right) return next.right === "none" ? `Stops ${N} using ${site}. Anything it was doing there is paused.` : next.right === "read" ? (prev.right === "act" ? `Stops ${N} clicking, typing and sending on ${site}. It can still look.` : `${N} can look at ${site} but not click, type or send there.`) : `${N} can click and type on ${site}, ${next.place === "own" ? "in its own browser, signed in with this login" : "in your Chrome, as you"}. Anything that sends or pays still asks you first.`;
  return next.place === "chrome" ? `${N} now works in your Chrome, signed in as you. You will see it happen.` : `${N} now works in its own browser. Your Chrome is not touched.`;
}

/** What the list already knows, else what opening the item answered. */
const usesOf = (v: View, it: VItem) => (it.uses.length ? it.uses : (v.secrets[it.id]?.uses ?? []));

function itemMore(v: View, it: VItem): string {
  const used = usesOf(v, it);
  const where = used.length ? `<div class="vt-fact"><span class="k">Where it is used</span><div class="v"><span class="vt-sentence">${andList(used.map((u) => (u.id ? `<button class="vt-word" data-a="useopen" data-u="${esc(u.id)}">${esc(u.name)}</button>` : esc(u.name))))}</span></div></div>` : "";
  let val: string;
  if (it.kind === "plain") val = "";
  else if (it.sites) val = `<div class="vt-fact"><span class="k">Login</span><div class="v"><span>${esc(it.user)}</span></div></div><div class="vt-fact"><span class="k">Password</span><div class="v"><span class="vt-code">••••••••••••••••</span><span class="vt-sub">Kept in the Vault. It is never shown.</span></div></div>`;
  else if (it.oauth) val = `<div class="vt-fact"><span class="k">Access</span><div class="v"><span>Signed in with Google. Vyre holds the token.</span></div></div>`;
  else val = secretFacts(v.secrets[it.id], it) || `<div class="vt-fact"><span class="k">Key</span><div class="v"><span class="vt-code">${esc(maskOnly(it.hint))}</span><span class="vt-sub">Kept in the Vault. It is never shown.</span></div></div>`;
  const wh = it.sites ? `<div class="vt-fact"><span class="k">Sites</span><div class="v vt-sites">${it.sites.map((r) => siteLine(v, it, r)).join("")}</div></div>` : whoBlock(v, it);
  const next = `<div class="vt-fact"><span class="k">Changes next</span><div class="v"><span>${esc(nextText(v, it))}</span>${it.warn && !v.renewed ? `<button class="vt-btn sm" data-a="renew" data-id="${esc(it.id)}">Renew</button>` : v.renewed && it.warn ? `<span class="vt-ok">${I.check}Asked for</span>` : ""}</div></div>`;
  const way = it.how === "Browser" ? `How ${castName("rook")} learned it` : it.how === "MCP" ? "How it was connected" : "How it was learned";
  return `<div class="vt-more"><div class="vt-fact"><span class="k">What it is</span><div class="v"><span>${esc(it.what || it.short)}</span></div></div>${val}${allowFacts(it)}${wh}${where}
    ${it.used === "" ? "" : `<div class="vt-fact"><span class="k">Last used</span><div class="v"><span>${esc(it.used || "Not used yet")}</span></div></div>`}${next}
    ${it.check ? `<button class="vt-go" data-a="check" data-id="${esc(it.id)}"><span>${esc(it.check.line)}</span>${I.chev}</button>` : ""}
    ${it.learn ? `<button class="vt-go" data-a="learned" data-id="${esc(it.learn)}"><span>${way}</span>${I.chev}</button>` : ""}${editFacts(v.edit[it.id], it, v.secrets[it.id])}${exportOne(it, v.secrets[it.id], v.can.copy)}${(v.secrets[it.id]?.may.change ? historyFacts(v.past[it.id], it.id, (w) => whoName(w, v.page.holders.find((h) => h.id === w)?.name), v.now) : "") + deleteFacts(v.secrets[it.id], it)}</div>`;
}

function visaRow(v: View): string {
  const c = v.page.card; if (!c) return "";
  const open = !!v.open["visa"], L = c.limits, tot = L.reduce((s, l) => s + l.limit, 0), used = L.reduce((s, l) => s + l.used, 0);
  const more = open ? `<div class="vt-more">
    ${L.map((l, i) => `<div class="vt-lim">${face(l.agent, 24)}<span class="nm">${esc(l.agent.name)}</span><span class="bar">${bar(l.limit ? Math.min(100, l.used / l.limit * 100) : 0, false, l.agent.id)}</span><span class="use">${l.limit ? (l.used ? "$" + l.used + " used" : "Not used") : "No card"}</span>
      <span class="vt-step"><button data-a="lim" data-i="${i}" data-d="-25" title="Lower the limit for ${esc(l.agent.name)}" aria-label="Lower the limit for ${esc(l.agent.name)}" ${l.limit <= l.used ? "disabled" : ""}>${I.minus}</button><span>$${l.limit}</span><button data-a="lim" data-i="${i}" data-d="25" title="Raise the limit for ${esc(l.agent.name)}" aria-label="Raise the limit for ${esc(l.agent.name)}">${I.plus}</button></span></div>`).join("")}
    <p class="vt-note">A monthly limit for each agent. A purchase over it asks you first. Vyre holds the card; an agent never sees the number.</p></div>` : "";
  return `<div class="vt-row${open ? " open" : ""}" data-row="visa"><div class="vt-main" role="button" tabindex="0" data-a="toggle" data-id="visa" aria-expanded="${open}"><span class="vt-gi">${I.card}</span><span class="vt-t"><b>Company Visa ending ${esc(c.last)}</b><span>$${used} of $${tot} in limits this month</span></span><span class="vt-r"><span class="vt-faces">${L.filter((l) => l.limit).map((l) => face(l.agent, 22)).join("")}</span><span class="vt-gauge">${bar(tot ? used / tot * 100 : 0)}</span><span class="vt-chev">${I.chev}</span></span></div>${more}</div>`;
}

/** Import a .env file, and export what is here as one */
function foot(v: View, some: boolean): string {
  const bring = v.can.pick ? `<button class="vt-link" data-a="envfile" style="padding-left:0">Import a .env file</button>` : "";
  const take = some && v.can.copy ? `<button class="vt-link" data-a="export" title="A secret never reaches a model">Export as a .env file</button>` : "";
  return bring || take ? `<p class="vt-foot">${I.lock}${bring}${take}</p>` : "";
}

/* ---------- the head and the groups ---------- */
const KINDS: [string, string][] = [["key", "Keys"], ["login", "Logins"], ["signin", "Sign-ins"], ["plain", "Not secrets"]];
const KINDWORD: Record<string, (n: number) => string> = {
  key: (n) => `${n} ${n === 1 ? "is a key" : "are keys"}`, login: (n) => `${n} ${n === 1 ? "is a login" : "are logins"}`,
  signin: (n) => `${n} ${n === 1 ? "is a sign-in" : "are sign-ins"}`, plain: (n) => `${n} ${n === 1 ? "is" : "are"} not ${n === 1 ? "a secret" : "secrets"}`,
};
interface G { id: string; key: string; title: string; items: VItem[]; word: (n: number) => string }
export function groupsOf(v: View): G[] {
  if (v.mode === "kind") return KINDS.map(([k, t]) => ({ id: "k:" + k, key: k, title: t, items: v.page.items.filter((i) => i.kind === k), word: KINDWORD[k]! })).filter((g) => g.items.length);
  return v.page.groups.map((g) => ({ id: g.id, key: g.id, title: g.title, items: v.page.items.filter((i) => i.group === g.id), word: (n: number) => `${n} ${n === 1 ? g.one : g.many}` })).filter((g) => g.items.length);
}
function head(v: View): string {
  const T = v.page.items.length, gs = groupsOf(v), warn = v.page.items.filter((i) => i.warn && !v.renewed);
  const parts = gs.map((g) => `<button class="vt-word${v.filter === g.id ? " on" : ""}" data-a="filter" data-id="${esc(g.id)}" aria-pressed="${v.filter === g.id}">${esc(g.word(g.items.length))}</button>`);
  const when = warn[0]?.status?.replace(/^Expires\s*/i, "") || "soon";
  const expw = warn.length ? ` <button class="vt-word a" data-a="expiring">${warn.length} ${warn.length === 1 ? "expires" : "expire"} ${esc(when)}</button>.` : "";
  return `<p class="vt-head"><b>${T}</b> ${T === 1 ? "key or login" : "keys and logins"}. ${andList(parts)}.${expw}</p>
    <p class="vt-modeline"><button class="vt-word" data-a="mode" title="Change grouping">Grouped by ${v.mode === "kind" ? "kind" : "what uses it"}</button>${v.filter ? ` <button class="vt-word" data-a="seeall">See all ${T}</button>` : ""}</p>`;
}

/** The line that takes a Delete back, at the top of the page */
const goneLine = (v: View) => (v.gone ? `<p class="vt-note" role="status">${esc(v.gone.name)} is in Trash. <button class="vt-word" data-a="undo" data-id="${esc(v.gone.id)}">Undo</button></p>` : "");

/** A phone has no box under the Vault, so the page carries one. vault.css shows it only there. */
export const PHONE_BOX = '<div class="vt-phonebox"><input data-pb="1" placeholder="Paste a key or a sign-in" aria-label="Paste a key or a sign-in" autocomplete="off" autocapitalize="off" spellcheck="false"><button data-a="phonebox">Add</button></div>';

export function render(v: View): string {
  if (v.failed) return `<div class="vt-page"><p class="vt-note" role="status">This did not load.</p>${btn("reload", "Try again")}</div>`;
  const T = v.page.items.length;
  const asked = askRows(v.asks, (id) => whoName(id, v.page.holders.find((h) => h.id === id)?.name));
  if (!T && !v.page.card && !v.forId) return `<div class="vt-page"><div data-result>${result(v)}</div>${goneLine(v)}${asked}${exportCard(v.ask, (id) => whoName(id, v.page.holders.find((h) => h.id === id)?.name))}${v.cls ? "" : `<p class="vt-hint">Nothing here yet. Paste a key or a sign-in in the box below.</p>`}${leftoverCard(v.leftovers, v.wiping)}${foot(v, false)}</div>`;
  if (v.forId) {
    const ctx = v.forId, its = v.page.items.filter((i) => i.uses.some((u) => u.id === ctx)), use = its[0]?.uses.find((u) => u.id === ctx);
    return `<div class="vt-page">
      <section class="vt-g vt-for"><h2 class="vt-sent"><button class="vt-word" data-a="useopen" data-u="${esc(ctx)}">${esc(use?.name || ctx)}</button> uses ${its.length} of your ${T} keys and logins.</h2><div class="vt-list">${its.map((i) => itemRow(v, i, ctx, true)).join("")}</div>
      <p class="vt-modeline" style="margin-top:16px"><button class="vt-word" data-a="seeall">See all ${T}</button></p></section></div>`;
  }
  const gs = groupsOf(v).filter((g) => !v.filter || g.id === v.filter);
  const groups = gs.map((g) => `<section class="vt-g"><h2>${esc(g.title)} <span class="q">${g.items.length}</span></h2><div class="vt-list">${g.items.map((i) => itemRow(v, i, v.mode === "kind" ? null : g.key, false)).join("")}</div></section>`).join("");
  return `<div class="vt-page">
    <div data-result>${result(v)}</div>
    ${goneLine(v)}
    ${asked}${exportCard(v.ask, (id) => whoName(id, v.page.holders.find((h) => h.id === id)?.name))}
    ${head(v)}
    ${groups}
    ${v.page.card ? `<section class="vt-g"><h2>Company card <span class="q">not counted above</span></h2><div class="vt-list">${visaRow(v)}</div></section>` : ""}
    ${leftoverCard(v.leftovers, v.wiping)}
    ${foot(v, true)}</div>`;
}
