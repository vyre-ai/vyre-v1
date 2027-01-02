// The Dashboard as one string of markup. Every word from data goes through esc().
import { esc } from "../esc.ts";
import { faceSvg } from "../faces/draw.ts";
import { againstName, periodName, spanName, comparedSpan, span } from "../../../../lib/period.ts";
import type { Against, PeriodKey } from "../../../../lib/period.ts";
import { change, figure, isNew, keyOf, standsOut, title, waiting, withWaiting } from "./model.ts";
import type { NumberInfo, Page, Value, Who } from "./queries.ts";
import { shape } from "../shape.ts";

export interface View {
  state: "loading" | "failed" | "ready";
  today: string;
  period: PeriodKey;
  against: Against;
  page: Page;
  numbers: NumberInfo[];
  now: Map<string, Value>;
  was: Map<string, Value>;
  who: Map<string, Who>;
  selected: string | null;
  menu: "period" | "against" | null;
  mine: boolean;
  canPublish: boolean;
  canUndo: boolean;
  note: string;
  /** The line behind the selected number: this time, and the time before. */
  trend: { now: number[]; was: number[] } | null;
}

export const PERIODS: PeriodKey[] = ["week", "month", "last", "quarter", "year"];

const info = (v: View, name: string): NumberInfo | undefined => v.numbers.find((n) => keyOf(n.name) === keyOf(name));
/** The numbers as drawn. */
export const drawn = (v: View): Page => withWaiting(v.page, v.numbers);
/** A count of what there is now, with no date on the things counted. */
const standing = (n: NumberInfo | undefined): boolean => n?.meaning?.rule.kind === "tasks" || (n?.meaning?.rule.kind === "records" && !n.meaning.rule.by);

function sentence(v: View): string {
  const word = (k: "period" | "against", text: string): string => {
    const opts =
      k === "period"
        ? PERIODS.map((p) => [p, periodName(p, v.today), p === v.period, spanName(span(p, v.today), v.today)] as const)
        : // a year against the year before is the same thing as against last year, so it is offered once
          (v.period === "year" ? (["before"] as const) : (["before", "lastyear"] as const)).map(
            (a) => [a, againstName(v.period, v.today, a), v.period === "year" || v.against === a, spanName(comparedSpan(v.period, v.today, a), v.today)] as const,
          );
    const menu =
      v.menu === k
        ? `<span data-closes='.db-wh[aria-expanded="true"]' class="db-menu" role="menu">${opts.map(([id, label, on, days]) => `<button role="menuitemradio" aria-checked="${on}" data-a="set-${k}" data-v="${esc(id)}"><span>${esc(title(label))}</span><em>${esc(days)}</em></button>`).join("")}</span>`
        : "";
    return `<span class="db-pick"><button class="db-wh" data-a="menu" data-v="${k}" aria-haspopup="menu" aria-expanded="${v.menu === k}">${esc(text)}</button>${menu}</span>`;
  };
  const out = standsOut(drawn(v).items.map((i) => ({ name: i.name, now: v.now.get(keyOf(i.name)), was: v.was.get(keyOf(i.name)) })));
  return `<h1 class="db-say">${word("period", periodName(v.period, v.today))} against <span class="db-end">${word("against", againstName(v.period, v.today, v.against))}.</span> <span>${esc(out)}</span></h1>`;
}

function node(v: View, name: string, size: number): string {
  const k = keyOf(name);
  const n = info(v, name);
  const value = v.now.get(k);
  const keeper = v.who.get((n?.meaning ?? n?.suggested)?.keeper ?? "");
  const face = keeper?.kind === "agent" ? `<span class="db-face v2-faces" role="img" aria-label="${esc(keeper.name)} keeps this">${faceSvg(keeper.id, 32, "idle")}</span>` : "";
  const sug = isNew(n);
  const shown = sug ? "" : value === undefined ? "…" : value.known && value.value !== undefined ? figure(value.value, value.currency) : "Not known";
  const delta = sug ? "" : change(value, v.was.get(k));
  const near = !v.selected || v.selected === k || drawn(v).links.some((l) => [keyOf(l.from), keyOf(l.to)].includes(k) && [keyOf(l.from), keyOf(l.to)].includes(v.selected!));
  const cls = `db-nd${near ? "" : " lo"}${waiting(n) ? " sug" : ""}${value && !value.known ? " unknown" : ""}`;
  return `<button class="${cls}" data-a="node" data-v="${esc(k)}" data-size="${size}" aria-pressed="${v.selected === k}">${face}<span class="db-c${shown.length > 8 ? " longer" : shown.length > 6 ? " long" : ""}">${esc(shown)}</span><span class="db-t">${esc(title(name))}${sug ? "?" : ""}</span>${delta ? `<span class="db-d">${esc(delta)}</span>` : ""}</button>`;
}

export function lines(v: View, page: Page = drawn(v)): { paths: string; words: string } {
  const at = new Map(page.items.map((i) => [keyOf(i.name), i]));
  let paths = "";
  let words = "";
  for (const l of page.links) {
    const a = at.get(keyOf(l.from));
    const b = at.get(keyOf(l.to));
    if (!a || !b) continue;
    const hot = v.selected !== null && [keyOf(l.from), keyOf(l.to)].includes(v.selected);
    const mid = (a.x + b.x) / 2;
    const dash = isNew(info(v, l.from)) || isNew(info(v, l.to)) ? " dash" : "";
    paths += `<path vector-effect="non-scaling-stroke" class="${hot ? "hi" : v.selected ? "lo" : ""}${dash}" d="M${a.x} ${a.y}C${mid} ${a.y} ${mid} ${b.y} ${b.x} ${b.y}"/>`;
    if (hot && l.verb) words += `<span class="db-vb" data-x="${mid}" data-y="${(a.y + b.y) / 2}">${esc(l.verb)}</span>`;
  }
  // the words are drawn after the numbers, so a number never covers them
  return { paths: `<svg class="db-ln" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">${paths}</svg>`, words };
}

function trendLine(v: View, label: string): string {
  const t = v.trend;
  if (!t || t.now.length < 3) return "";
  const all = [...t.now, ...t.was];
  const hi = Math.max(...all);
  const lo = Math.min(0, ...all);
  const path = (l: number[]): string =>
    l.map((x, i) => `${i ? "L" : "M"}${((i / Math.max(1, l.length - 1)) * 320).toFixed(1)} ${(46 - ((x - lo) / (hi - lo || 1)) * 42).toFixed(1)}`).join("");
  return `<svg class="db-tr" viewBox="0 0 320 50" role="img" aria-label="${esc(label)}">${t.was.length > 2 ? `<path class="p" d="${path(t.was)}"/>` : ""}<path d="${path(t.now)}"/></svg>`;
}

/** "Booked calls: 3 from 1 to 22 December, 2 from 1 to 22 November." */
export function figureLine(v: View, name: string): string {
  const k = keyOf(name);
  const now = v.now.get(k);
  const was = v.was.get(k);
  if (!now) return "";
  if (!now.known || now.value === undefined) return now.why ?? now.ask ?? "";
  if (standing(info(v, name)) && !now.asOf) return `${title(name)}: ${figure(now.value, now.currency)} today.`;
  const here = `${figure(now.value, now.currency)} ${now.asOf ? `on ${spanName({ from: now.asOf, to: now.asOf }, v.today)}` : `from ${spanName(span(v.period, v.today), v.today)}`}`;
  const there = was?.known && was.value !== undefined ? `, ${figure(was.value, was.currency)} from ${spanName(comparedSpan(v.period, v.today, v.against), v.today)}` : "";
  return `${title(name)}: ${here}${there}.`;
}

/** What somebody suggests a number should mean, and the admin's two answers. */
function suggestion(v: View, key: string, n: NumberInfo): string {
  const s = n.suggested!;
  const by = v.who.get(s.by)?.name;
  const answers = v.canPublish
    ? `<div class="db-acts"><button class="db-b2" data-a="reject" data-v="${esc(key)}">Deny</button><button class="db-b1" data-a="accept" data-v="${esc(key)}">Allow for everyone</button></div>`
    : `<p class="db-mu">An admin decides if this is what it means.</p>`;
  return `<p class="db-l1">${esc(`${by ? `${by} suggests` : "Suggested"}: ${s.sentence}`)}</p>${answers}`;
}

function caption(v: View): string {
  const sel = v.selected ? drawn(v).items.find((i) => keyOf(i.name) === v.selected) : undefined;
  const mineBar = (text: string): string =>
    `<div class="db-chg" role="status"><p>${esc(text)}</p>${v.canUndo ? `<button class="db-w2" data-a="undo">Undo</button>` : ""}${v.mine ? `<button class="db-w2" data-a="back">Back to everyone's page</button>${v.canPublish ? `<button class="db-w2" data-a="publish">Show everyone</button>` : ""}` : ""}</div>`;
  if (v.note) return mineBar(v.note);
  if (sel) {
    const n = info(v, sel.name);
    if (isNew(n)) return suggestion(v, v.selected!, n!);
    const line = figureLine(v, sel.name);
    const means = n?.meaning?.sentence ?? v.now.get(keyOf(sel.name))?.sentence ?? "";
    const list = n?.meaning?.rule.kind === "records" && n.meaning.rule.type ? `<button class="db-w2" data-a="list" data-v="${esc(n.meaning.rule.type)}">Open the list</button>` : "";
    return `<div class="db-sl">${trendLine(v, line)}<div>${line ? `<b class="db-l1">${esc(line)}</b>` : ""}${esc(means)} ${list}</div></div>${waiting(n) ? suggestion(v, v.selected!, n!) : ""}`;
  }
  if (v.mine) return mineBar("Only you see the page like this.");
  return `<p class="db-mu">${esc(`${spanName(span(v.period, v.today), v.today)}, against ${spanName(comparedSpan(v.period, v.today, v.against), v.today)}`)}</p>`;
}

/** The drawing has no switch at the top, so the business map is one quiet link at the foot. */
const TO_MAP = `<p class="db-other"><button class="db-w2" data-a="tab" data-v="map">See your business as a map</button></p>`;

export function render(v: View, under = ""): string {
  if (v.state === "loading") return `<div class="db-state">${shape("tiles")}${TO_MAP}</div>`;
  if (v.state === "failed") return `<div class="db-state" role="alert"><p>Your numbers did not load.</p><button class="db-b2" data-a="retry">Try again</button>${TO_MAP}</div>`;
  const page = drawn(v);
  if (!page.items.length) {
    const none = v.numbers.length === 0;
    return `<div class="db-state"><h1 class="db-say">${none ? "No numbers yet." : "This page is empty."}</h1><p class="db-mu">${none ? "Ask an agent what you want to count. It suggests what the number means, and it shows here once an admin accepts it." : "Type “show” and the name of a number to add it."}</p>${v.mine || v.canUndo ? `<div class="db-acts">${v.canUndo ? `<button class="db-w2" data-a="undo">Undo</button>` : ""}<button class="db-w2" data-a="back">Back to everyone's page</button></div>` : ""}${TO_MAP}</div>`;
  }
  const rows = Math.ceil(page.items.length / 8);
  const more = v.numbers.length > v.page.items.length && !v.mine && v.page.items.length >= 60 ? `<p class="db-mu">Showing ${v.page.items.length} of ${v.numbers.length} numbers.</p>` : "";
  const links = lines(v);
  return `<div class="db-page"><div class="db-top">${sentence(v)}<button class="db-w2" data-a="tv">Show on a TV</button></div><div class="db-map${rows > 4 ? " tall" : ""}" data-rows="${rows}">${links.paths}${page.items.map((i) => node(v, i.name, i.size)).join("")}${links.words}</div><div class="db-cap">${caption(v)}${more}${TO_MAP}</div>${under}</div>`;
}
