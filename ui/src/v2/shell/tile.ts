// How a tile of Home decides what it shows (DESIGN-HOME-TILES, "How a tile decides"; the drawing prototypes/next-new-talk). Plain rules over the project's own
// facts: the kind picks the figure and the picture, then the word on the right. A fact that is missing leaves its picture out; nothing here is made up.
import { clockIn, currentZones, dateIn, dayIn, partsIn } from "../../../../lib/zones.ts";
import { COLOURS, recipe } from "../faces/shapes.ts";
import { written } from "./measure.ts";
import type { Project } from "./types.ts";
import { esc, faceHtml } from "./util.ts";

export type Kind = "number" | "stops" | "runs" | "days" | "bare";

/** The first that fits: a number to reach, stops, a next run, days; with none of their facts, nothing to draw. */
export function kind(p: Project): Kind {
  if (p.target != null) return "number";
  if (p.stops && p.stops.total > 1) return "stops";
  if (p.runs) return "runs";
  if (p.days && p.days.length && p.from != null) return "days";
  return "bare";
}

/* days and clock times are read in the Space's time zone, so two members see the same day */
const zone = (): string => currentZones().space;
/** Calendar days from one moment to another. */
const daysFrom = (a: number, b: number): number => dayIn(b, zone()) - dayIn(a, zone());
/** "6 Nov". */
export const dm = (t: number): string => dateIn(t, zone()).split(" ").slice(1).join(" ");
const clockOf = (t: number): string => clockIn(t, zone()).replace(":00", "");
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const said = (p: Project, v: number): string => (p.unit ? written(v, p.unit) : String(v));

export interface Figure {
  big: string;
  of: string;
  /** The big part is a word, not a number. */
  word: boolean;
}

export function figure(p: Project, now: number): Figure {
  const k = kind(p);
  if (k === "stops" && p.stops) return { big: String(p.stops.done), of: `of ${p.stops.total} ${p.stops.what || "tasks"}`, word: false };
  if (k === "runs" && p.runs) {
    const ahead = daysFrom(now, p.runs.next);
    const big = ahead <= 0 ? "Today" : ahead === 1 ? "Tomorrow" : ahead < 7 ? WEEKDAYS[partsIn(p.runs.next, zone()).dow]! : dm(p.runs.next);
    return { big, of: ahead === 1 ? "" : clockOf(p.runs.next), word: false };
  }
  if (k === "days" && p.from != null) {
    const day = Math.max(1, daysFrom(p.from, now) + 1);
    const long = p.to != null ? daysFrom(p.from, p.to) : 0;
    /* past its last day, "of 17" would read as nonsense: the day alone */
    return { big: `Day ${day}`, of: day <= long ? `of ${long}` : "", word: false };
  }
  if (p.steps?.length) {
    const at = Math.min(Math.max(p.stepAt ?? 0, 0), p.steps.length - 1);
    return { big: String(at + 1), of: `of ${p.steps.length}, ${(p.steps[at] ?? "").toLowerCase()}`, word: false };
  }
  if (p.word) return { big: p.word, of: p.wordSub ?? "", word: true };
  return { big: p.num, of: p.of, word: false };
}

const OVER: Record<string, string> = { done: "Done", missed: "Missed", paused: "Paused", stuck: "Stuck", waiting: "Waiting", stopped: "Stopped" };

/** The word on the right. Empty where there is nothing to say: repeating work that goes well. */
export function state(p: Project): string {
  const over = OVER[p.status ?? ""] ?? (p.paused ? "Paused" : p.missed ? "Missed" : "");
  if (p.ask && over !== "Missed") return "Needs you";
  if (over) return over;
  const k = kind(p);
  /* the number's word is the server's own judgement (verdict.ts), only shortened */
  if (k === "number") return p.trend === "Too early to call" ? "Too early" : p.trend;
  if (k === "runs") return p.runs?.ok.at(-1) === false ? "Failed" : "";
  if (p.draft) return "Draft";
  return p.trend === "On the way" ? "Working" : stage(p.trend);
}

/** "Planning" is where every new project stands: a card does not say it. */
export const stage = (trend: string): string => (trend === "Planning" ? "" : trend);

/** Stopped work is drawn grey. */
export const isOff = (p: Project): boolean => !!p.paused || p.status === "paused" || p.status === "stopped";

/** A line through every reading that never overshoots one. */
function smooth(q: ReadonlyArray<readonly [number, number]>): string {
  const n = q.length;
  const x = (i: number): number => q[i]![0];
  const y = (i: number): number => q[i]![1];
  const r = (v: number): string => v.toFixed(1);
  if (n < 2) return `M${r(x(0))} ${r(y(0))}l.01 0`;
  const d: number[] = [];
  for (let i = 0; i < n - 1; i++) d.push((y(i + 1) - y(i)) / (x(i + 1) - x(i) || 1));
  const m = q.map((_, i) => (i === 0 ? d[0]! : i === n - 1 ? d[n - 2]! : d[i - 1]! * d[i]! <= 0 ? 0 : (2 * d[i - 1]! * d[i]!) / (d[i - 1]! + d[i]!)));
  let s = `M${r(x(0))} ${r(y(0))}`;
  for (let i = 1; i < n; i++) {
    const h = (x(i) - x(i - 1)) / 3;
    s += `C${r(x(i - 1) + h)} ${r(y(i - 1) + m[i - 1]! * h)} ${r(x(i) - h)} ${r(y(i) - m[i]! * h)} ${r(x(i))} ${r(y(i))}`;
  }
  return s;
}

const YB = 76;
const YT = 36;

/**
 * The picture at the foot of a tile, `width` pixels wide, `edge` in from each side. The lead agent's face stands where the work is now.
 * With a fact missing there is only the face, at the bottom left.
 */
export function picture(p: Project, width: number, edge = 24): string {
  const lead = p.team[0];
  const off = isOff(p);
  const c = off || !lead ? "var(--faint)" : COLOURS[recipe(lead.id).colour]?.body ?? "var(--faint)";
  const x0 = edge + 5;
  const x1 = width - edge - 5;
  const xr = width - edge - 14;
  const y = YB - 6;
  const dot = (x: number, at: number, on: boolean): string => on
    ? `<circle cx="${x}" cy="${at}" r="5" fill="${c}"/>`
    : `<circle cx="${x}" cy="${at}" r="4.25" fill="var(--tile)" stroke="var(--faint)" stroke-opacity=".55" stroke-width="1.5"/>`;
  const line = (d: string): string => `<path class="ln" pathLength="1" d="${d}" fill="none" stroke="${c}" stroke-width="2.5" stroke-linecap="round"/>`;
  const draw = (g: string, path: string, left: string, right: string, dotted = false): string => {
    const face = lead ? `<i class="fc${dotted ? " on" : ""}" style="offset-path:path('${path}')">${faceHtml(lead, 40)}</i>` : "";
    return `${g ? `<svg class="g" aria-hidden="true">${g}</svg>` : ""}${face}${left || right ? `<span class="ends">${left ? `<small>${esc(left)}</small>` : ""}${right ? `<small class="r">${esc(right)}</small>` : ""}</span>` : ""}`;
  };
  const k = kind(p);
  if (k === "number" && p.from != null && p.to != null && p.to > p.from && p.start != null && p.target != null && p.readings) {
    const { from, to, start, target } = p;
    const all = p.readings.map((r) => r.value).concat(start, target);
    const lo = Math.min(...all);
    const span = Math.max(...all) - lo || 1;
    /* as drawn, the line and the pace it needs run from edge to edge; a goal only just begun keeps in from the edge, so the face is whole */
    const when = (t: number): number => Math.min(1, Math.max(0, (t - from) / (to - from)));
    const [a, b] = when(p.readings.at(-1)?.at ?? from) * width < 24 ? [x0, x1] : [0, width];
    const X = (t: number): number => a + (b - a) * when(t);
    const Y = (v: number): number => YB - (YB - YT) * ((v - lo) / span);
    const pts = p.readings.length ? p.readings.map((r): [number, number] => [X(r.at), Y(r.value)]) : [[a, Y(start)] as [number, number]];
    /* it began at the goal's start value, so the line does too */
    if (a === 0 && pts[0]![0] > 1) pts.unshift([0, Y(start)]);
    const path = smooth(pts);
    const last = pts[pts.length - 1]!;
    const id = `tg-${p.id.replace(/[^\w-]/g, "_")}`;
    const g = `<defs><linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="0" y1="30" x2="0" y2="102"><stop stop-color="${c}" stop-opacity=".34"/><stop offset="1" stop-color="${c}" stop-opacity="0"/></linearGradient></defs>`
      + `<line x1="${a}" y1="${Y(start)}" x2="${b}" y2="${Y(target)}" stroke="var(--faint)" stroke-opacity=".6" stroke-width="1.5" stroke-dasharray="0 6" stroke-linecap="round"/>`
      + `<path class="ar" d="${path}L${last[0]} 104L${pts[0]![0]} 104Z" fill="url(#${id})"/>${line(path)}`;
    return draw(g, path, dm(from), `${said(p, target)} by ${dm(to)}`);
  }
  if (k === "stops" && p.stops) {
    const { total: n, done, now } = p.stops;
    const at = Math.min(Math.max(done, 0), n - 1);
    const X = (i: number): number => x0 + ((x1 - x0) * i) / (n - 1);
    const x = Math.min(width - edge - 14, n > 12 ? x0 + ((x1 - x0) * Math.min(done, n)) / n : X(at));
    const path = `M${x0} ${y}L${x + 0.01} ${y}`;
    const dots = n > 12 ? "" : Array.from({ length: n }, (_, i) => dot(X(i), y, i < done || i === at)).join("");
    const g = `<line x1="${x0}" y1="${y}" x2="${x1}" y2="${y}" stroke="var(--faint)" stroke-opacity=".28" stroke-width="2.5" stroke-linecap="round"/>${line(path)}${dots}`;
    return draw(g, path, p.status === "done" ? "" : now ?? `${done} done`, p.to != null ? `by ${dm(p.to)}` : "", true);
  }
  if (k === "runs" && p.runs) {
    const rs = p.runs.ok.slice(-7);
    const skip = 7 - rs.length;
    const X = (i: number): number => x0 + ((xr - x0) * i) / 7;
    const marks = rs.map((ok, i) => ok ? dot(X(i + skip), y, true) : `<path d="M${X(i + skip) - 4} ${y - 4}l8 8m0-8l-8 8" stroke="var(--ink)" stroke-width="2" stroke-linecap="round"/>`).join("");
    return draw(marks + dot(xr, y, false), `M${x0} ${y}L${xr} ${y}`, rs.length ? `Last ${rs.length}` : "", "Next", true);
  }
  if (k === "days" && p.days) {
    const d = p.days.slice(-14);
    const n = d.length;
    const most = Math.max(...d, 1);
    const tall = (v: number): number => (v ? 6 + (22 * v) / most : 2);
    const X = (i: number): number => (n > 1 ? x0 - 1 + ((xr - x0 + 1) * i) / (n - 1) : xr);
    const top = YB - tall(d[n - 1]!);
    const bars = d.map((v, i) => `<rect x="${X(i) - 4}" y="${YB - tall(v)}" width="8" height="${tall(v)}" rx="${v ? 3 : 1}" fill="${v ? (i === n - 1 ? c : `color-mix(in srgb,${c} 45%,var(--tile))`) : "var(--faint)"}"${v ? "" : ' opacity=".35"'}/>`).join("");
    return draw(bars, `M${xr} ${top - 0.01}L${xr} ${top}`, "Work each day", "Today");
  }
  return draw("", `M${x0 + 9} ${YB + 8}l.01 0`, "", "");
}
