// The four instruments beside a chat (speed, context, accounts, computers) and the page of each. Plain data in, a tree out.
// Every number here was measured (modules/engine/handlers/figures.ts). One that was not has no tile, no row and no words in its place.
import { money } from "../money.ts";
import { contextCard, type ContextMap, type ContextShown } from "./context-mountain.ts";
import { resetWhen } from "./ai-menu.ts";
import { h, type Child, type VNode } from "./vnode.ts";

interface Limit { pct: number; resetsAt?: number }
/** What core's view hands over as `numbers`. */
export interface Figures {
  agents: Array<{ agentId: string; speed?: number; context?: { used: number; window: number; approximate?: boolean }; model?: string; firstWordMs?: number; contextTrail?: number[]; contextMap?: ContextMap }>;
  speeds?: number[];
  accounts: Array<{ name: string; provider: string; agentIds: string[]; session?: Limit; week?: Limit; costMicros?: number }>;
  othersBusy: string[];
  computers: Array<{ machineId: string; name: string; cpuPct: number; memUsedBytes: number; memBytes: number; diskPct?: number; cpuTrail?: number[] }>;
}

export type Instrument = "speed" | "context" | "accounts" | "computers";
const NAMES: Record<Instrument, string> = { speed: "Speed", context: "Context", accounts: "Accounts", computers: "Computers" };
const FULL = 76;
const HOT = 88;

const whole = (n: number): number => Math.round(n);
const share = (used: number, of: number): number => whole((used / of) * 100);
const thousands = (n: number): string => (n < 1000 ? String(n) : `${whole(n / 1000)}k`);
const dollars = (micros: number): string => money(Math.round(micros / 10_000) / 100);

/** The agent in front when it has the number, else the first one that does. */
const pick = <T>(f: Figures, front: string, of: (a: Figures["agents"][number]) => T | undefined): T | undefined => {
  const mine = f.agents.find((a) => a.agentId === front);
  return (mine && of(mine)) ?? f.agents.map(of).find((x) => x !== undefined);
};

function spark(values: number[], height: number, top: number): VNode {
  const step = 200 / (values.length - 1);
  const line = values.map((v, i) => `${i ? "L" : "M"}${(i * step).toFixed(1)} ${(height - 2 - (Math.min(v, top) / top) * (height - 4)).toFixed(1)}`).join("");
  const path = (cls: string, d: string): VNode => h("path", { svg: true, cls, attrs: { d } });
  return h("svg", { svg: true, cls: "in-spark", attrs: { viewBox: `0 0 200 ${height}`, height: String(height), preserveAspectRatio: "none", "aria-hidden": "true" } }, path("in-area", `${line}L200 ${height}L0 ${height}Z`), path("in-line", line));
}

const course = (values: number[] | undefined, height: number, top?: number): VNode | null =>
  values && values.length > 1 ? spark(values, height, top ?? (Math.max(...values) * 1.1 || 1)) : null;

const bar = (pct: number, hot: boolean): VNode => h("span", { cls: "in-bar", attrs: { "aria-hidden": "true" } }, h("i", { cls: hot ? "in-hot" : "", vars: { "--in-pct": `${Math.min(100, Math.max(0, whole(pct)))}%` } }));

const big = (value: string, unit: string): VNode => h("span", { cls: "in-num" }, value, h("small", null, unit));

/** One line of a small list: a name, what was measured for it, and a bar when that is a share. */
const measure = (name: string, value: string, pct?: number, hot = false): Child[] => [h("span", { cls: "in-of" }, name), h("span", { cls: hot ? "in-val in-hot" : "in-val" }, value), pct === undefined ? null : bar(pct, hot)];

function speedTile(f: Figures, front: string): Child[] | null {
  const now = pick(f, front, (a) => a.speed);
  const last = f.speeds?.at(-1);
  if (now === undefined && last === undefined) return null;
  return [course(f.speeds, 30), now !== undefined ? big(String(now), "tokens/s") : big(String(last), "tokens/s, last step")];
}

function contextTile(f: Figures, front: string): Child[] | null {
  const c = pick(f, front, (a) => a.context);
  if (!c) return null;
  const pct = share(c.used, c.window);
  return [big(`${c.approximate ? "about " : ""}${pct}%`, "full"), bar(pct, pct >= FULL)];
}

function accountsTile(f: Figures): Child[] | null {
  const rows = f.accounts.slice(0, 2).flatMap((a) => {
    if (a.session) return measure(a.name, `${whole(a.session.pct)}%`, a.session.pct, a.session.pct >= HOT);
    if (a.week) return measure(a.name, `${whole(a.week.pct)}% of the week`, a.week.pct, a.week.pct >= HOT);
    return measure(a.name, a.costMicros !== undefined ? dollars(a.costMicros) : "In use");
  });
  if (!rows.length && f.othersBusy.length) rows.push(...measure("Somebody else's", "Busy"));
  return rows.length ? [h("span", { cls: "in-list" }, rows)] : null;
}

function computersTile(f: Figures): Child[] | null {
  const rows = f.computers.slice(0, 2).flatMap((m) => measure(m.name, `${whole(m.cpuPct)}%`, m.cpuPct, m.cpuPct >= HOT));
  return rows.length ? [h("span", { cls: "in-list" }, rows)] : null;
}

/** The tiles that have something to show, or nothing at all. A press asks for that page. */
export function instrumentTiles(f: Figures | undefined, front: string): VNode | null {
  if (!f) return null;
  const all: Array<[Instrument, Child[] | null]> = [["speed", speedTile(f, front)], ["context", contextTile(f, front)], ["accounts", accountsTile(f)], ["computers", computersTile(f)]];
  const tiles = all.flatMap(([id, body]) =>
    body ? [h("button", { cls: "in-tile", act: "instrument", data: { key: "in:" + id, id }, attrs: { type: "button" } }, h("span", { cls: "in-name" }, NAMES[id]), body)] : [],
  );
  return tiles.length ? h("div", { cls: "in-tiles", data: { key: "in-tiles" } }, tiles) : null;
}

const card = (title: string | null, ...body: Child[]): VNode => h("section", { cls: "in-card" }, title ? h("h3", null, title) : null, body);
const numbers = (all: Array<[string, string] | null>): VNode => h("div", { cls: "in-bigs" }, all.flatMap((x) => (x ? [h("div", null, h("span", { cls: "in-num" }, x[0]), h("span", { cls: "in-under" }, x[1]))] : [])));

type Names = (agentId: string) => string;

function speedPage(f: Figures, front: string, nameOf: Names): Child[] | null {
  const now = pick(f, front, (a) => a.speed);
  const last = f.speeds?.at(-1);
  const first = pick(f, front, (a) => a.firstWordMs);
  if (now === undefined && last === undefined && first === undefined) return null;
  const speed: [string, string] | null = now !== undefined ? [String(now), "tokens a second"] : last !== undefined ? [String(last), "tokens a second, last step"] : null;
  const graph = course(f.speeds, 110);
  return [
    card(null, numbers([speed, first === undefined ? null : [`${(first / 1000).toFixed(1)} s`, "to the first word"]])),
    graph ? card("Tokens a second", graph) : null,
    card("Who writes", h("div", { cls: "in-list" }, f.agents.flatMap((a) => measure([nameOf(a.agentId), a.model].filter(Boolean).join(", "), a.speed !== undefined ? `${a.speed} tokens a second` : "")))),
  ];
}

function contextPage(f: Figures, _front: string, nameOf: Names, _now: number, shown: ContextShown): Child[] | null {
  const cards = f.agents.flatMap((a) => {
    const c = a.context;
    if (!c) return [];
    if (a.contextMap && a.contextMap.messages.length > 1) return [contextCard(nameOf(a.agentId), a.contextMap, shown)];
    const pct = share(c.used, c.window);
    const graph = course(a.contextTrail, 52, c.window);
    return [card(nameOf(a.agentId), h("p", null, `${pct}% full, ${thousands(c.used)} of ${thousands(c.window)} tokens`), bar(pct, pct >= FULL), graph ? h("p", { cls: "in-under" }, "Over time") : null, graph)];
  });
  return cards.length ? cards : null;
}

function accountsPage(f: Figures, _front: string, nameOf: Names, now: number): Child[] | null {
  const cards = f.accounts.map((a) => {
    const limit = (words: string, l: Limit | undefined): Child[] => (l ? measure(words + (l.resetsAt ? `, free again ${resetWhen(l.resetsAt, now)}` : ""), `${whole(l.pct)}%`, l.pct, l.pct >= HOT) : []);
    const rows = [...limit("This session", a.session), ...limit("This week", a.week), ...(a.costMicros !== undefined ? measure("Spent on your work in this chat", dollars(a.costMicros)) : [])];
    return card(a.name, h("p", null, a.agentIds.map(nameOf).join(", ")), rows.length ? h("div", { cls: "in-list" }, rows) : null);
  });
  if (f.othersBusy.length) cards.push(card(null, h("p", null, `Somebody else's account is busy with ${f.othersBusy.map(nameOf).join(", ")}`)));
  return cards.length ? cards : null;
}

function computersPage(f: Figures): Child[] | null {
  const cards = f.computers.map((m) => {
    const graph = course(m.cpuTrail, 84, 100);
    return card(m.name, numbers([[`${whole(m.cpuPct)}%`, "of the processor"], [`${share(m.memUsedBytes, m.memBytes)}%`, "of the memory"], m.diskPct === undefined ? null : [`${m.diskPct}%`, "of the disk"]]), graph ? h("p", { cls: "in-under" }, "Processor, last hour") : null, graph);
  });
  return cards.length ? cards : null;
}

const PAGES: Record<Instrument, (f: Figures, front: string, nameOf: Names, now: number, shown: ContextShown) => Child[] | null> = { speed: speedPage, context: contextPage, accounts: accountsPage, computers: computersPage };

/** One instrument's page, under the side's own header; "instrument-back" leads back. Nothing when there is no longer anything to show. */
export function instrumentPage(which: Instrument, f: Figures | undefined, nameOf: Names, now: number, front = "", shown: ContextShown = {}): VNode | null {
  const body = f ? PAGES[which](f, front, nameOf, now, shown) : null;
  if (!body) return null;
  return h("div", { cls: "in-page", data: { key: "in-page:" + which } }, h("header", { cls: "in-head" }, h("button", { cls: "in-back", act: "instrument-back", attrs: { type: "button", "aria-label": "Back" } }, "\u2039"), h("h2", null, NAMES[which])), body);
}
