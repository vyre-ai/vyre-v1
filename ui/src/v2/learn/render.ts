// The words and the markup of the place and of one item. Pure: a state in, a string out.
// Every value that came from data goes through esc(). Only the static markup below is written as HTML.
import type { Item, Part, Place, Probe, Who } from "./queries.ts";
import { esc, stripBidi } from "../esc.ts";
import { faceSvg } from "../faces/draw.ts";


const P = (d: string, w = 1.6) => `<svg class="ic" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const I = {
  chevR: P('<path d="M6.5 4.5L10 8l-3.5 3.5"/>'),
  chevD: P('<path d="M4.5 6.5L8 10l3.5-3.5"/>'),
  back: P('<path d="M10 3.5L5.5 8l4.5 4.5"/>'),
  undo: P('<path d="M5.5 6.5H10a3 3 0 010 6H6.5"/><path d="M7.5 4L5 6.5 7.5 9"/>'),
};

export type Tab = "all" | "skills" | "connectors";
export interface Conn {
  name: string;
  addr: string;
  tools: Probe["tools"];
  ag: Record<string, boolean>;
  done: boolean;
  existing?: string | undefined;
  unknown?: boolean | undefined;
}
export interface View {
  items: Item[];
  place: Place;
  tab: Tab;
  nav: string | null;
  fold: boolean;
  conn: Conn | null;
  msg: string | null;
  undo: { id: string; was: string; text: string } | null;
  diff: Record<string, boolean>;
  sugNo: Record<string, boolean>;
  askShare: string | null;
  sendTo: string | null;
  sentTo: { id: string; text: string } | null;
  /** The agents any item names, in order; a new connector starts with the first two on */
  agents: { id: string; name: string }[];
}

const kindWord: Record<string, string> = { app: "Connector", connection: "Connector", skill: "Skill" };
const whoSays = (it: Item) => (it.reach === "me" ? "Only you have it." : `Shared with ${it.who}.`);
const LW = (l: string) => (/^last/.test(l) ? l : "last " + l);
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export const face = (w: Who, size = 18): string => (w.agent ? `<span class="v2-faces" role="img" aria-label="${esc(w.name)}" data-agent="${esc(w.id)}" style="width:${size}px;height:${size}px">${faceSvg(w.id, size)}</span>` : "");
const writer = (w: Who) => (w.agent ? `<span class="wr">${face(w)}<span>${esc(w.name)}</span></span>` : `<span class="wr"><span>${esc(w.name)}</span></span>`);
const pw = (a: string, t: string, id?: string, cls = "") => `<button class="pw${cls ? " " + cls : ""}" data-a="${a}"${id ? ` data-id="${esc(id)}"` : ""}>${esc(t)}</button>`;
const btn = (a: string, t: string, id: string, cls = "") => `<button class="btn${cls ? " " + cls : ""}" data-a="${a}" data-id="${esc(id)}">${esc(t)}</button>`;
const sec = (label: string, body: string) => `<section class="sec"><div class="sl"><span>${esc(label)}</span></div>${body}</section>`;
const diffBox = (b: string, a: string) => `<div class="df"><div class="d-"><span>Before</span>${esc(b)}</div><div class="d+"><span>After</span>${esc(a)}</div></div>`;

export const counted = (it: Item) => ["inuse", "trial", "stale"].includes(it.state);
const isRe = (it: Item) => ["retired", "stale"].includes(it.state);
const cnt = (v: View, kind: "skill" | "connector") => v.items.filter((x) => (kind === "skill" ? x.kind === "skill" : x.kind !== "skill") && counted(x)).length;
const cntKind = (v: View, k: string) => v.items.filter((x) => x.kind === k && counted(x)).length;
const openSug = (v: View, it: Item) => (it.suggestions || []).filter((s) => !v.sugNo[it.id + s.id]);

export function doneWords(it: Item): string {
  switch (it.state) {
    case "inuse": return it.used ? `used ${it.used} times, ${LW(it.last)}` : "Active";
    case "trial": return `Testing: ${it.worked} of ${it.tries || it.used} worked`;
    case "draft": return "Draft, not active yet";
    case "held": return "Waiting for you";
    case "stale": return `Outdated: not used in ${it.idle || 60} days`;
    default: return `Archived ${it.retiredOn || ""}`.trim();
  }
}
export function stateWords(it: Item): string {
  switch (it.state) {
    case "inuse": return it.used ? `Active. Used ${it.used} times, ${LW(it.last)}.` : "Active.";
    case "trial": return `Testing: ${it.worked} of ${it.tries || it.used} worked.`;
    case "draft": return it.by.agent ? `Draft. ${it.by.name} wrote it and it is not active yet.` : "Waiting for you. Your agents do not use it yet.";
    case "held": return "Waiting for you. Your agents do not use it yet.";
    case "stale": return `Outdated. Not used in ${it.idle || 60} days.`;
    default: return `Archived${it.retiredOn ? " on " + it.retiredOn : ""}. Kept, never loaded.`;
  }
}
/** The one line under the head: how many are in testing and how many wait for a person */
export function secondLine(v: View): string {
  const all = v.items;
  const tr = all.filter((x) => x.state === "trial").length;
  const sug = all.reduce((n, x) => n + openSug(v, x).length, 0);
  const rv = sug + all.filter((x) => x.state === "draft").length + all.filter((x) => x.state === "held").length;
  return (tr ? tr + " in testing" + (rv ? ", " : ".") : "") + (rv ? rv + " " + (rv === 1 ? "needs" : "need") + " your review." : "");
}

function row(it: Item): string {
  const to = it.state === "draft" ? "Draft" : it.state === "held" ? "Only you" : it.who;
  const hl = ["stale", "trial", "draft", "held"].includes(it.state) ? " hl" : "";
  return `<button class="kr" data-a="open" data-id="${esc(it.id)}"><span class="k1"><span class="kn">${esc(stripBidi(it.name))}${it.kind === "connection" ? '<span class="kk">MCP server</span>' : ""}</span><span class="kl">${esc(stripBidi(it.line))}</span></span><span class="k2">${esc(to)}</span><span class="k3${hl}">${esc(doneWords(it))}</span><span class="k4">${writer(it.by)}</span></button>`;
}

export function viewKnow(v: View, bar: string): string {
  if (!v.items.length) return `<div class="kh">Nothing here yet.</div>${bar}${v.msg ? `<div class="find-n">${esc(v.msg)}</div>` : ""}`;
  const tab = v.tab;
  const all = v.items.filter((x) => tab === "all" || (tab === "skills" ? x.kind === "skill" : x.kind !== "skill"));
  const need = all.filter((x) => ["trial", "draft", "held"].includes(x.state) || openSug(v, x).length > 0);
  const use = all.filter((x) => x.state === "inuse" && !need.includes(x));
  const old = all.filter((x) => isRe(x) && !need.includes(x));
  const head3 = (t: string) => `<div class="kg"><span>${t}</span></div>`;
  const tabs = ([["all", "All"], ["skills", "Skills"], ["connectors", "Connectors"]] as const)
    .map(([k, t]) => `<button class="tb${tab === k ? " on" : ""}" role="tab" aria-selected="${tab === k}" data-a="tab" data-id="${k}">${t}</button>`).join("");
  const nS = `<button class="pw" data-a="tab" data-id="skills">${cnt(v, "skill")} ${cnt(v, "skill") === 1 ? "skill" : "skills"}</button>`;
  const nC = `<button class="pw" data-a="tab" data-id="connectors">${cnt(v, "connector")} ${cnt(v, "connector") === 1 ? "connector" : "connectors"}</button>`;
  const mcp = v.items.filter((x) => x.kind === "connection").length;
  const apps = cnt(v, "connector") - mcp;
  const made = mcp && apps > 0 ? `: ${apps} ${apps === 1 ? "app" : "apps"} its agents learned and ${mcp} MCP ${mcp === 1 ? "server" : "servers"}` : "";
  // a company is named, as drawn; your own Space is yours and needs no name
  const org = v.place.org && v.place.org !== "Personal" ? v.place.org : "";
  return `<div class="kh">${org ? `${esc(org)} follows ${nS} and has ${nC}` : `${nS} and ${nC}`}${made}.</div>
    <div class="ks">${esc(secondLine(v))}</div>
    ${bar}
    ${v.undo ? `<div class="kmsg">${esc(v.undo.text)} <button class="ibt" data-a="undo" title="Undo" aria-label="Undo">${I.undo}</button></div>` : ""}
    <div class="tabs" role="tablist">${tabs}</div>
    ${need.length ? head3("Needs review") + need.map(row).join("") : ""}
    ${use.length ? head3("Active") + use.map(row).join("") : ""}
    ${old.length ? `<button class="kg fold" data-a="fold" aria-expanded="${v.fold}"><span>Outdated and archived</span><span class="kn2">${old.length}</span><span class="ch" title="${v.fold ? "Hide" : "Show"}">${v.fold ? I.chevD : I.chevR}</span></button>${v.fold ? old.map(row).join("") : ""}` : ""}
    ${v.msg ? `<div class="find-n">${esc(v.msg)}</div>` : ""}<div class="padb"></div>`;
}

/* ---------- one item ---------- */
const agentsLine = (it: Item) => it.agents.map((a) => `<button class="ag${a.on ? "" : " off"}" data-a="agtog" data-id="${esc(it.id)}" data-v="${esc(a.id)}" aria-pressed="${a.on}">${face({ id: a.id, name: a.name, agent: true })}<span>${esc(a.name)}${a.on ? "" : " is off"}</span></button>`).join("");
const tool = (t: string, e: string) => `<div class="tl two"><span class="nm">${esc(t)}</span><span class="ef${e === "sends" || e === "spends" ? " am" : ""}">${esc(e)}</span></div>`;

const listed = (xs: string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}` : xs[0] ?? "");
/** What a skill from somebody else asks for, only from what it lists itself */
function asks(it: Item): string {
  const { hosts, keys } = it.needs, n = it.scripts ?? 0;
  const parts = [
    ...(hosts.length ? [`to reach ${listed(hosts)}`] : []),
    ...(keys.length ? [`to use the ${keys.length > 1 ? "keys" : "key"} ${listed(keys)}`] : []),
    ...(n ? [`to run ${n > 1 ? `${n} scripts` : "a script"} it brings`] : []),
  ];
  return `${parts.length ? `It asks ${listed(parts)}.` : "It lists no key, no address and no script."} If you add it, all your agents can use it.`;
}

function moment(v: View, it: Item): string {
  void v;
  const by = it.by.name;
  if (it.state === "draft") return `<p class="gist big">${it.by.agent ? `${esc(by)} did this three times the same way, then wrote it down. It is a draft until you decide.` : `${esc(by)} shared this with you. ${esc(asks(it))}`}</p><div class="acts">${btn("keep", "Save", it.id, "pri")}${btn("first", "Edit", it.id)}${btn("notnow", "Dismiss", it.id)}</div>`;
  if (it.state === "trial") return `<p class="gist big">${esc(by)} uses it and Vyre counts how it goes. You can ${pw("trust", "Mark as active", it.id)} or ${pw("retire", "Archive", it.id)}.</p>`;
  if (it.state === "held") return `<p class="gist big">This came from outside, from a link: ${esc(stripBidi(it.link))}. ${esc(asks(it))}</p><div class="acts">${btn("allow", "Allow", it.id, "pri")}${btn("retire", "Deny", it.id)}</div>`;
  if (it.state === "stale") return `<p class="gist big">${esc(stateWords(it))} ${esc(it.why || "")}</p><div class="acts">${btn("retire", "Archive", it.id, "pri")}${btn("bring", "Mark as active", it.id)}${btn("first", "Ask " + by + " to update it", it.id)}</div>`;
  if (it.state === "retired") return `<p class="gist big">${esc(stateWords(it))} ${esc(it.why || "")} ${pw("bring", "Restore", it.id)}.</p>`;
  const ch = it.versions.find((x) => x.before);
  if (it.changed && ch) return `<p class="gist big">${esc(it.changed)} ${pw("dif", "See the difference", it.id + ":" + ch.id)}.</p>`;
  return "";
}

function partsOf(v: View, it: Item): string {
  void v;
  if (it.kind === "app") return it.parts.map((p) => tool(p.name, p.effect)).join("") + (it.moreTools ? `<div class="more">and ${it.moreTools} more</div>` : "");
  if (it.kind === "connection") {
    return it.parts.map((t: Part, i) => `<div class="tl two"><span class="nm">${esc(t.name)}${t.note ? `<span class="nw"> ${esc(t.note)}</span>` : ""}</span><span class="sw"><span class="ef${t.effect === "sends" || t.effect === "spends" ? " am" : ""}">${esc(t.effect)}</span><button class="pw sm" data-a="tooltog" data-id="${esc(it.id)}" data-v="${i}" aria-pressed="${!!t.on}">${t.on ? "On" : "Off"}</button></span></div>`).join("");
  }
  return it.parts.map((p) => {
    const c = p.check || "";
    const said = /^(reads|writes|sends|reaches|spends|changes)\b/i.test(c) ? esc(cap(c)) : "Checks that " + esc(c);
    return `<div class="step"><div class="t">${esc(p.name)}</div><div class="c">${said}.</div></div>`;
  }).join("");
}

export function itemPage(v: View, it: Item, part = ""): string {
  const sug = openSug(v, it);
  const needs = [
    ...it.needs.keys.map((k) => `<div class="nd"><button class="pw" data-a="key" data-id="${esc(it.id)}">${esc(k)}</button></div>`),
    ...it.needs.hosts.map((h) => `<div class="nd"><span>Reaches ${esc(h)}</span></div>`),
    ...it.needs.knows.map((x) => { const f = v.items.find((y) => y.name === x); return `<div class="nd"><span>Uses</span> ${f ? `<button class="pw" data-a="open" data-id="${esc(f.id)}">${esc(x)}</button>` : `<span>${esc(x)}</span>`}</div>`; }),
  ].join("") || '<div class="nd dim">Nothing. It needs no keys and reaches no outside host.</div>';
  const shareAsk = v.askShare === it.id ? `<div class="ask2"><p>${esc(it.by.name)} wrote this. Sharing something an agent wrote with everyone here needs your yes once.</p><div class="acts">${btn("yesshare", "Share with everyone", it.id, "pri")}${btn("notyet", "Not yet", it.id)}</div></div>` : "";
  const peer = it.peer || "";
  const sendTo = v.sendTo === it.id ? `<div class="ask2"><p>${esc(peer)} keeps it in step with yours, so every change you make reaches them. Or they take their own copy, which stays as it is today.</p><div class="acts">${btn("keepstep", "Keep in step", it.id, "pri")}${btn("owncopy", "Their own copy", it.id)}</div></div>` : "";
  const reachBtns = (["me:only you", "people:these people", "project:this project", "everyone:everyone here"] as const).map((x) => { const [r, t] = x.split(":") as [string, string]; return `<button class="pw${it.reach === r ? " cur" : ""}" data-a="reach" data-id="${esc(it.id)}" data-v="${r}" aria-pressed="${it.reach === r}">${t}</button>`; }).join(", ");
  const sent = v.sentTo && v.sentTo.id === it.id ? ` ${esc(v.sentTo.text)}` : peer ? ` ${pw("sendto", "Send it to " + peer, it.id)}.` : "";
  const who = `<p class="wh">${esc(whoSays(it))} Change to ${reachBtns}.${sent}</p>${shareAsk}${sendTo}${it.projectCopy ? `<p class="wh dim">${esc(it.projectCopy)}. ${pw("dif", "See the difference", it.id + ":proj")}.</p>${v.diff[it.id + ":proj"] ? diffBox("Write two lines that answer what they said", "Write one line, then the booking link") : ""}` : ""}<div class="ags">${agentsLine(it)}</div>`;
  const recent = (it.recent || []).map((r) => `<button class="lg" data-a="ledger" data-id="${esc(r.ref)}"><span>${esc(r.when)}</span><span>${esc(r.who)}: ${esc(r.what)}</span><span class="dim">${r.ok ? "worked" : "failed"}</span></button>`).join("");
  const usage = it.used ? `<p class="wh">Used ${it.used} times. ${it.worked} worked${it.failed ? `, ${it.failed} failed` : ""}. ${esc(cap(LW(it.last)))}, by ${esc(it.by.name)}.</p>${recent}` : "";
  const vs = it.versions.map((x, i) => `<div class="vr"><div class="v1"><b>${esc(x.id)}</b> ${esc(x.when)}, ${esc(x.by.name)}. ${esc(x.why)}</div><div class="v2">${x.before ? pw("dif", v.diff[it.id + ":" + x.id] ? "Hide the difference" : "See the difference", it.id + ":" + x.id) : ""}${i > 0 ? " " + pw("restore", "Restore", it.id + ":" + x.id) : '<span class="dim">current</span>'}</div>${x.before && v.diff[it.id + ":" + x.id] ? diffBox(x.before, x.after || "") : ""}</div>`).join("");
  const sugs = sug.map((s) => `<div class="vr sg"><div class="v1"><b>Suggested</b> by ${esc(s.by.name)}: ${esc(s.line)}</div><div class="v2">${pw("dif", "See the difference", it.id + ":" + s.id)}</div>${v.diff[it.id + ":" + s.id] ? diffBox(s.before, s.after) : ""}<div class="acts">${btn("take", "Accept", it.id + ":" + s.id, "pri")}${btn("nosug", "Reject", it.id + ":" + s.id)}</div></div>`).join("");
  const lead = /^Brought in/.test(it.line) ? "Read first by" : it.kind === "connection" ? "Connected by" : it.kind === "app" ? "Learned by" : "Written by";
  const chg = it.changed ? it.versions.find((x) => x.before) : undefined;
  return `<div class="bk"><button class="ibt" data-a="back" title="Skills &amp; Connectors" aria-label="Back to Skills &amp; Connectors">${I.back}</button><span class="dim"> ${kindWord[it.kind]}</span></div>
    <div class="sub st1">${esc(stateWords(it))}${it.origin === "outside" ? " From outside." : ""}</div>
    ${moment(v, it)}${chg && v.diff[it.id + ":" + chg.id] ? diffBox(chg.before || "", chg.after || "") : ""}
    ${sec("Description", `<p class="wh">${esc(it.line)} ${lead} ${esc(it.by.name)}.${it.kind === "connection" ? " An MCP server." : ""}</p>`)}
    ${sec(it.kind === "skill" ? "Steps" : "Tools", partsOf(v, it) + (it.kind === "app" ? `<div class="more">${pw("learn", "See how it was learned", it.id)}.</div>` : ""))}
    ${sec("Requires", needs)}
    ${sec("Shared with", who)}
    ${usage ? sec("Usage", usage) : ""}
    ${part}
    ${sec("Version history", sugs + vs)}
    ${v.msg ? `<div class="find-n">${esc(v.msg)}</div>` : ""}<div class="padb"></div>`;
}

/* ---------- connect by an address ---------- */
export function connPage(v: View): string {
  const c = v.conn!;
  const tl = c.tools;
  const n = (e: string) => tl.filter((t) => t.effect === e).length;
  const agl = v.agents.map((a) => `<button class="ag${c.ag[a.id] ? "" : " off"}" data-a="cagtog" data-v="${esc(a.id)}" aria-pressed="${!!c.ag[a.id]}">${face({ id: a.id, name: a.name, agent: true })}<span>${esc(a.name)}${c.ag[a.id] ? "" : " is off"}</span></button>`).join("");
  const fresh = tl.filter((t) => t.note).length;
  const sentence = c.existing
    ? `${esc(c.name)} is already connected. Reading its address again found ${fresh ? (fresh === 1 ? "one tool" : fresh + " tools") + " that " + (fresh === 1 ? "was" : "were") + " not there before. " + (fresh === 1 ? "It starts" : "They start") + " Off." : "nothing new."}`
    : c.unknown
      ? `${esc(c.name)} will tell its tools once it is connected. Nothing runs yet.`
      : `${esc(c.name)} offers ${tl.length} tools: ${n("reads")} read, ${n("changes")} change and ${n("sends")} send. Nothing runs yet.`;
  const tools = tl.map((t) => `<div class="tl two"><span class="nm">${esc(t.name)}${t.note ? `<span class="nw"> ${esc(t.note)}</span>` : ""}</span><span class="sw"><span class="ef${t.effect === "sends" ? " am" : ""}">${esc(t.effect)}</span><span class="dim">${t.note ? "Off" : t.effect === "sends" ? "Off until you allow it" : "On"}</span></span></div>`).join("");
  return `<div class="bk"><button class="ibt" data-a="back" title="Skills &amp; Connectors" aria-label="Back to Skills &amp; Connectors">${I.back}</button><span class="dim"> Connector ${esc(c.name)}</span></div>
  <div class="sub st1">${c.done ? "Connected. Sending tools are Off until you turn them On." : `Read ${esc(c.addr)} just now.`}</div>
  <p class="gist big">${sentence} ${c.done ? "" : "Choose which agents have it On."}</p>
  ${tl.length ? sec("Tools", tools) : ""}
  ${sec("Shared with", `<div class="ags" style="padding-top:12px">${agl}</div>`)}
  ${c.done ? `<div class="acts" style="margin-top:22px"><span class="dim">Connected. New tools it offers later arrive Off.</span> ${pw("openconn", "Open it", c.existing || "")}</div>` : `<div class="acts" style="margin-top:24px"><button class="btn pri" data-a="connectgo">Connect it</button><button class="btn" data-a="back">Not now</button></div>`}`;
}

/** What the connector panels add: buttons above the list, and a part of one connector's page. Both are markup already made safe. */
export interface Extra { bar: string; item: string }

export function render(v: View, extra: Extra = { bar: "", item: "" }): string {
  if (v.nav === "connect" && v.conn) return connPage(v);
  if (v.nav) { const it = v.items.find((x) => x.id === v.nav); if (it) return itemPage(v, it, extra.item); }
  return viewKnow(v, extra.bar);
}
