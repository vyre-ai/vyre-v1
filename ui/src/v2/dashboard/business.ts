// The business as a picture: every thing the company keeps, how they connect, and the words it has for them.
// Nothing is stored but where each one sits. It is read live as the person looking, so it is always right and never shows a list they may not open.
import { esc } from "../esc.ts";
import { shape } from "../shape.ts";
import { addAppView } from "./addapp.ts";
import type { AddApp } from "./addapp.ts";
import { figure, title } from "./model.ts";
import { counting } from "./counting.ts";
import type { NumberInfo, Page, Thing } from "./queries.ts";

/** More than this and the picture can not be read, so the best connected are drawn and the rest said. */
export const MOST_THINGS = 40;

export interface Place {
  list: string;
  x: number;
  y: number;
}
export interface App {
  connectionId: string;
  connector: string;
  title: string;
  state: string;
}
export interface MapView {
  state: "loading" | "failed" | "ready";
  things: Thing[];
  /** How many there are of each, when it is known. `part`: some are hidden from this person. */
  counts: Map<string, { n: number; part: boolean }>;
  numbers: NumberInfo[];
  page: Page;
  selected: string | null;
  note: string;
  mine: boolean;
  canPublish: boolean;
  canUndo: boolean;
  /** Only where somebody can be asked: the person's own agent. */
  canAsk: boolean;
  /** This person may change the lists themselves: names and how they connect. */
  canShape: boolean;
  /** A change waiting for the person's yes, or the names being typed. */
  step: Change | null;
  /** A connected app this person has not answered about yet. */
  app: App | null;
  /** The app being looked at from its API docs, when that is open. */
  add: AddApp | null;
}
export type Change = { do: "connect"; from: string; to: string } | { do: "rename"; list: string };

/** A field key made from a word, not one the list already has. */
export function fieldKey(word: string, taken: readonly string[]): string {
  const slug = word.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^[^a-z]+|_+$/g, "").slice(0, 40) || "link";
  let key = slug;
  for (let n = 2; taken.includes(key); n++) key = `${slug}_${n}`;
  return key;
}
export const connected = (things: Thing[], a: string, b: string): boolean => edges(things).some((e) => (e.from === a && e.to === b) || (e.from === b && e.to === a));

interface Edge {
  from: string;
  to: string;
  via: string;
}
/** Lines between two drawn things. */
export const edges = (things: Thing[]): Edge[] => {
  const there = new Set(things.map((t) => t.list));
  return things.flatMap((t) => t.links.flatMap((l) => (there.has(l.to) && l.to !== t.list ? [{ from: t.list, to: l.to, via: l.via }] : [])));
};

/** The things drawn: the best connected first, then the fullest. */
export const shown = (v: Pick<MapView, "things" | "counts">): Thing[] => {
  const all = edges(v.things);
  const degree = (k: string): number => all.filter((e) => e.from === k || e.to === k).length;
  return [...v.things]
    .sort((a, b) => degree(b.list) - degree(a.list) || (v.counts.get(b.list)?.n ?? 0) - (v.counts.get(a.list)?.n ?? 0) || a.many.localeCompare(b.many))
    .slice(0, MOST_THINGS);
};

/** Where each sits: where the person put it, else the best connected in the middle and the others around it. */
export function places(drawn: Thing[], kept: Place[] = []): Map<string, Place> {
  const at = new Map(kept.map((p) => [p.list, p]));
  const out = new Map<string, Place>();
  const rings = [1, 6, 12, 21];
  let i = 0;
  let ring = 0;
  let seat = 0;
  for (const t of drawn) {
    if (seat >= rings[ring]!) {
      ring++;
      seat = 0;
    }
    const across = Math.min(rings[ring]!, drawn.length - (i - seat));
    const turn = (seat / across) * Math.PI * 2 - Math.PI / 2 + ring * 0.4;
    const r = ring === 0 ? 0 : ring === 1 ? 0.62 : ring === 2 ? 0.86 : 1;
    out.set(t.list, at.get(t.list) ?? { list: t.list, x: round(50 + Math.cos(turn) * r * 42), y: round(50 + Math.sin(turn) * r * 40) });
    i++;
    seat++;
  }
  return out;
}
const round = (n: number): number => Math.round(n * 10) / 10;

export function mapLines(v: MapView, drawn = shown(v), at = places(drawn, v.page.places)): string {
  const paths = edges(drawn).map((e) => {
    const a = at.get(e.from)!;
    const b = at.get(e.to)!;
    const mid = (a.x + b.x) / 2;
    const hot = v.selected === e.from || v.selected === e.to;
    return `<path vector-effect="non-scaling-stroke" class="${hot ? "hi" : v.selected ? "lo" : ""}" d="M${a.x} ${a.y}C${mid} ${a.y} ${mid} ${b.y} ${b.x} ${b.y}"/>`;
  });
  return `<svg class="db-ln" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">${paths.join("")}</svg>`;
}

const amount = (v: MapView, list: string): string => {
  const c = v.counts.get(list);
  return c ? figure(c.n) : "…";
};
const nameOf = (v: MapView, list: string): string => v.things.find((t) => t.list === list)?.many ?? list;
/** "Client of", "has deals": what a thing is joined to, both ways round. */
const joined = (v: MapView, t: Thing): string[] => [
  ...new Set([...t.links.map((l) => l.to), ...v.things.filter((o) => o.links.some((l) => l.to === t.list)).map((o) => o.list)].filter((k) => k !== t.list && v.things.some((o) => o.list === k))),
];

function node(v: MapView, t: Thing, near: boolean): string {
  // the list's own name is not said twice
  const words = t.kinds.filter((k) => k.name.toLowerCase() !== t.many.toLowerCase()).map((k) => title(k.name)).join(", ");
  const to = joined(v, t).map((k) => nameOf(v, k));
  const asked = waitingWords(v.numbers, t.list).length;
  return `<button class="db-nd db-th${near ? "" : " lo"}" data-a="thing" data-v="${esc(t.list)}" aria-pressed="${v.selected === t.list}"><span class="db-c">${esc(amount(v, t.list))}</span><span class="db-t">${esc(title(t.many))}</span>${words ? `<span class="db-d">${esc(words)}</span>` : ""}${asked && v.canPublish ? `<span class="db-ask">${asked === 1 ? "1 word to check" : `${asked} words to check`}</span>` : ""}${to.length ? `<span class="db-to">Joined to ${esc(to.join(", "))}</span>` : ""}</button>`;
}

/** The words waiting for an admin's yes that are counted from this list. */
export const waitingWords = (numbers: NumberInfo[], list: string): NumberInfo[] =>
  numbers.filter((n) => n.suggested?.rule.kind === "records" && n.suggested.rule.type === list);

/** A meaning somebody suggested: the words, exactly what would be counted, and the admin's two answers. */
function suggested(v: MapView, t: Thing, n: NumberInfo): string {
  const s = n.suggested!;
  const answers = v.canPublish
    ? `<div class="db-acts"><button class="db-b1" data-a="use-word" data-v="${esc(n.name)}">Use for everyone</button><button class="db-w2" data-a="drop-word" data-v="${esc(n.name)}">No</button></div>`
    : `<p class="db-mu">An admin decides if this is what it means.</p>`;
  // words that narrow nothing are easy to say yes to by mistake
  const every = s.rule.kind === "records" && !s.rule.filter && !s.rule.sum && !s.rule.by ? ` Every ${t.one.toLowerCase()} is counted, so if the words mean fewer, press No.` : "";
  return `<div class="db-wait"><p>Suggested meaning of <b>${esc(title(n.name))}</b>${n.meaning ? " (a change)" : ""}: ${esc(s.sentence)}</p><p class="db-mu">${esc(counting(s.rule, t.many) + every)}</p>${answers}</div>`;
}

function about(v: MapView, t: Thing): string {
  const c = v.counts.get(t.list);
  const out = t.links.filter((l) => v.things.some((o) => o.list === l.to)).map((l) => title(nameOf(v, l.to)));
  const back = v.things.filter((o) => o.list !== t.list && o.links.some((l) => l.to === t.list)).map((o) => title(o.many));
  const counted = v.numbers.filter((n) => n.meaning?.rule.kind === "records" && n.meaning.rule.type === t.list);
  const rule = (name: string): string => {
    const r = v.numbers.find((n) => n.name === name)?.meaning?.rule;
    return r ? `<span class="db-how">${esc(counting(r, t.many))}</span>` : "";
  };
  const rows = [
    ...t.kinds.map((k) => `<div class="db-row"><dt>${esc(k.name.toLowerCase() === t.many.toLowerCase() ? "Means" : title(k.name))}</dt><dd>${esc(k.sentence)}${rule(k.name)}</dd></div>`),
    out.length ? `<div class="db-row"><dt>Connects to</dt><dd>${esc([...new Set(out)].join(", "))}</dd></div>` : "",
    back.length ? `<div class="db-row"><dt>Used by</dt><dd>${esc(back.join(", "))}</dd></div>` : "",
    counted.some((n) => !t.kinds.some((k) => k.name === n.name)) ? `<div class="db-row"><dt>Counted from it</dt><dd>${esc(counted.filter((n) => !t.kinds.some((k) => k.name === n.name)).map((n) => title(n.name)).join(", "))}</dd></div>` : "",
  ].join("");
  const teach = v.canAsk
    ? `<form class="db-teach" data-v="${esc(t.list)}"><input name="say" maxlength="200" autocomplete="off" aria-label="Say what a word means" placeholder="Say what a word means: an active ${esc(t.one.toLowerCase())} is one that…"><button class="db-b1">Tell my agent</button></form>`
    : "";
  const others = v.things.filter((o) => o.list !== t.list && !connected(v.things, t.list, o.list));
  const shape_ = v.canShape
    ? `<div class="db-shape"><button class="db-w2" data-a="rename" data-v="${esc(t.list)}">Rename</button>${others.length ? `<details class="db-connect"><summary class="db-w2">Connect to</summary><div>${others.map((o) => `<button class="db-opt" data-a="connectto" data-v="${esc(o.list)}">${esc(title(o.many))}</button>`).join("")}</div></details>` : ""}</div>`
    : "";
  return `<div class="db-about" role="region" aria-label="${esc(title(t.many))}"><div class="db-ah"><h2>${esc(title(t.many))}</h2><span class="db-mu">${esc(c ? `${figure(c.n)} now${c.part ? " that you can see" : ""}` : "")}</span><button class="db-w2" data-a="list" data-v="${esc(t.list)}">Open the list</button></div>${rows ? `<dl>${rows}</dl>` : `<p class="db-mu">No words for it yet, and it is not joined to anything.</p>`}${waitingWords(v.numbers, t.list).map((n) => suggested(v, t, n)).join("")}${shape_}${teach}</div>`;
}

/** The change asked about, in words, with its yes and no. */
function question(v: MapView): string {
  const s = v.step;
  if (!s) return "";
  if (s.do === "rename") {
    const t = v.things.find((x) => x.list === s.list);
    if (!t) return "";
    return `<form class="db-about db-rename" data-v="${esc(t.list)}"><h2>Rename ${esc(title(t.many))}</h2><label>One is called <input name="one" maxlength="40" required value="${esc(t.one)}"></label><label>Many are called <input name="many" maxlength="40" required value="${esc(t.many)}"></label><p class="db-mu">Everyone sees the new name. Nothing in the list changes.</p><div class="db-acts"><button class="db-b1">Rename</button><button type="button" class="db-w2" data-a="no" data-v="">Cancel</button></div></form>`;
  }
  const from = v.things.find((x) => x.list === s.from);
  const to = v.things.find((x) => x.list === s.to);
  if (!from || !to) return "";
  return `<div class="db-about" role="alertdialog" aria-label="Connect them?"><h2>Connect ${esc(title(from.many))} and ${esc(title(to.many))}?</h2><p>Each ${esc(from.one.toLowerCase())} gets a place to pick ${/^[aeiou]/i.test(to.one) ? "an" : "a"} ${esc(to.one.toLowerCase())}, and each ${esc(to.one.toLowerCase())} shows its ${esc(from.many.toLowerCase())}. This changes the list for everyone.</p><div class="db-acts"><button class="db-b1" data-a="yes" data-v="">Connect</button><button class="db-w2" data-a="swap" data-v="">The other way round</button><button class="db-w2" data-a="no" data-v="">Cancel</button></div></div>`;
}

const newApp = (a: App): string =>
  `<div class="db-about db-new"><h2>${esc(a.title)} is connected.</h2><p>Does your business run on what is in it? Your agent can look, and suggest lists, links and words. Nothing changes without your yes.</p><div class="db-acts"><button class="db-b1" data-a="look" data-v="${esc(a.connectionId)}">Ask your agent</button><button class="db-w2" data-a="skip" data-v="${esc(a.connectionId)}">Not this one</button></div></div>`;

export function renderMap(v: MapView): string {
  if (v.state === "loading") return `<div class="db-state">${shape("tiles")}</div>`;
  if (v.state === "failed") return `<div class="db-state" role="alert"><p>Your map did not load.</p><button class="db-b2" data-a="retry">Try again</button></div>`;
  const asks = v.app && v.canAsk ? newApp(v.app) : "";
  if (!v.things.length)
    return `${asks}<div class="db-state"><h1 class="db-say">Nothing on your map yet.</h1><p class="db-mu">It draws itself from the lists you keep. Start a list in Data, or tell an agent what your business keeps track of.</p><div class="db-acts"><button class="db-b2" data-a="list" data-v="">Open Data</button></div>${addAppView(v.add, v.canAsk)}</div>`;
  const drawn = shown(v);
  const at = places(drawn, v.page.places);
  const sel = drawn.find((t) => t.list === v.selected);
  const near = sel ? new Set([sel.list, ...joined(v, sel)]) : null;
  const rest = v.things.length - drawn.length;
  const bar = v.note || v.mine
    ? `<div class="db-chg" role="status"><p>${esc(v.note || "Only you see the map like this.")}</p>${v.canUndo ? `<button class="db-w2" data-a="undo">Undo</button>` : ""}${v.mine ? `<button class="db-w2" data-a="back">Back to everyone's page</button>${v.canPublish ? `<button class="db-w2" data-a="publish">Show everyone</button>` : ""}` : ""}</div>`
    : "";
  const head = `<h1 class="db-say">Your business. <span>${esc(`${v.things.length} ${v.things.length === 1 ? "thing" : "things"}, ${edges(v.things).length} ${edges(v.things).length === 1 ? "link" : "links"}.`)}</span></h1>`;
  const rows = Math.ceil(drawn.length / 5);
  return `${head}<div class="db-map${rows > 3 ? " tall" : ""}" data-rows="${rows}">${mapLines(v, drawn, at)}${drawn.map((t) => node(v, t, !near || near.has(t.list))).join("")}</div><div class="db-cap">${v.step ? question(v) : sel ? about(v, sel) : asks}${bar}${!sel && !bar ? `<p class="db-mu">${v.canShape ? "Press one to see what it is. Drag to arrange, or drop one on another to connect them." : "Press one to see what it is. Drag to arrange."}</p>` : ""}${rest > 0 ? `<p class="db-mu">${esc(`${rest} more with no links are not drawn.`)}</p>` : ""}</div>${addAppView(v.add, v.canAsk)}`;
}
