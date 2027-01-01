// The one large chart of a period: full, half, empty down the side, days or hours along the foot, one line per computer.
// The chosen computer's line is the strong one. It draws the points the computers reported, and a gap stays a gap.
import { clockIn, dateIn, deviceZone } from "../../../../lib/zones.ts";
import { esc } from "../esc.ts";
import type { Machine, One, Point, Range, Who } from "./queries.ts";

const HIGH = 200,
  TOP = 28;
const y = (pct: number): number => HIGH - (Math.max(0, Math.min(100, pct)) / 100) * (HIGH - TOP);

/** The line through the points that have a reading; a missing one breaks it. */
export function path(points: Point[]): string {
  let out = "",
    on = false;
  points.forEach((p, i) => {
    if (p.cpuPct === undefined) {
      on = false;
      return;
    }
    out += `${on ? "L" : "M"}${i + 0.5} ${y(p.cpuPct).toFixed(1)}${on ? "" : "h0"}`;
    on = true;
  });
  return out;
}

const DAY = 86_400_000;
const clock = (t: number): string => clockIn(t, deviceZone());
const day = (t: number): string => dateIn(t, deviceZone()).split(" ")[0]!;
const date = (t: number): string => dateIn(t, deviceZone()).split(" ").slice(1).join(" ");
export const when = (t: number, range: Range): string => (range === "24h" ? clock(t) : `${range === "7d" ? day(t) : date(t)} ${clock(t)}`);

/** Over this much processor a computer counts as busy. */
const BUSY = 80;
type Read = { name: string; points: Point[]; used?: One["used"] };

export const spent = (minutes: number): string => (minutes < 60 ? `${minutes} min` : `${Math.round(minutes / 60)} h`);

const NAMED = 3;
/** "Mira, 3 h": who worked on the computer in the time, the longest first. */
export function usedBy(used: Array<{ agentId: string; minutes: number }>, who: Who[]): string {
  const named = used.flatMap((u) => {
    const name = who.find((w) => w.id === u.agentId)?.name;
    return name ? [{ name, minutes: u.minutes }] : [];
  });
  const unnamed = used.filter((u) => !who.some((w) => w.id === u.agentId)).reduce((n, u) => n + u.minutes, 0);
  if (unnamed) named.push({ name: "another agent", minutes: unnamed });
  const said = named.slice(0, NAMED).map((u) => `${u.name}, ${spent(u.minutes)}`);
  if (named.length > NAMED) said.push(`and ${named.length - NAMED} more`);
  return said.join(" · ");
}

/** What the chart's lines say in words, the hardest worked first. A computer with no reading in the time is left out. */
export function usageHtml(lines: Read[], range: Range, who: Who[] = []): string {
  const rows = lines.flatMap((l) => {
    const read = l.points.filter((p): p is Point & { cpuPct: number } => p.cpuPct !== undefined);
    if (!read.length) return [];
    const peak = read.reduce((a, p) => (p.cpuPct > a.cpuPct ? p : a));
    const mean = read.reduce((n, p) => n + p.cpuPct, 0) / read.length;
    const busy = Math.round((read.filter((p) => p.cpuPct >= BUSY).length / read.length) * 100);
    return [{ name: l.name, mean, peak, busy, by: usedBy(l.used?.[range] ?? [], who) }];
  });
  if (!rows.length) return "";
  rows.sort((a, b) => b.mean - a.mean);
  return `<div class="cm-use">${rows
    .map((r) => `<div class="cm-used"><b>${esc(r.name)}</b><span>Usually ${Math.round(r.mean)}%</span><span>Busiest ${Math.round(r.peak.cpuPct)}% at ${esc(when(r.peak.t, range))}</span><span>${r.busy ? `Over ${BUSY}% for ${r.busy}% of the time` : `Never over ${BUSY}%`}</span>${r.by ? `<span class="cm-by">Used by ${esc(r.by)}</span>` : ""}</div>`)
    .join("")}<button type="button" class="cm-again" data-k="csv">Download</button></div>`;
}

/** The same readings as a sheet. A name that a sheet would run as a formula is held back with a quote mark. */
export function csvOf(lines: Read[]): string {
  const cell = (s: string): string => `"${(/^[=+@-]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`;
  const rows = lines.flatMap((l) => l.points.filter((p) => p.cpuPct !== undefined).map((p) => `${new Date(p.t).toISOString()},${cell(l.name)},${p.cpuPct}`));
  return ["time (UTC),computer,processor %", ...rows].join("\n") + "\n";
}

/** More lines than this and the names no longer fit beside the chart: they are listed under it, and the card shows the busiest. */
export const NAMES_BESIDE = 12;

/** Each line's name stands where the line ends, pushed apart so two never sit on each other. Percent of the chart's height. */
export function ends(lines: Line[]): number[] {
  const at = lines.map((l, i) => ({ i, top: (y([...l.points].reverse().find((p) => p.cpuPct !== undefined)?.cpuPct ?? 0) / HIGH) * 100 })).sort((a, b) => a.top - b.top);
  const APART = 8;
  at.forEach((x, k) => k && (x.top = Math.max(x.top, at[k - 1]!.top + APART)));
  // and back up from the foot, so pushing them apart never puts a name under the chart
  for (let k = at.length - 1; k >= 0; k--) at[k]!.top = Math.min(at[k]!.top, k === at.length - 1 ? 100 : at[k + 1]!.top - APART);
  return at.sort((a, b) => a.i - b.i).map((x) => x.top);
}

/** Words under the chart at even distances: every four hours, every day, every week. */
function ticks(times: number[], range: Range): string {
  const every = range === "24h" ? times.length / 6 : range === "7d" ? times.length / 7 : (times.length * 7) / 30;
  let out = "";
  for (let i = 0; Math.round(i) < times.length - 2; i += every) {
    const at = Math.round(i),
      t = times[at]!;
    out += `<span data-x="${at / times.length}">${esc(range === "24h" ? clock(t).replace(":00", "") : range === "7d" ? day(t + DAY / 24) : date(t))}</span>`;
  }
  return out;
}

export interface Line {
  machine: Machine;
  name: string;
  points: Point[];
}

export function chartHtml(lines: Line[], range: Range, chosen: string | null): string {
  const times = lines[0]?.points.map((p) => p.t) ?? [];
  const n = times.length;
  const paths = lines
    .map((l) => `<path class="cm-line${chosen === l.machine.machineId ? " on" : chosen ? " off" : ""}" data-line="${esc(l.machine.machineId)}" d="${path(l.points)}"/>`)
    .join("");
  const tops = ends(lines);
  const names = lines.map((l, i) => `<span data-top="${tops[i]!.toFixed(1)}" data-name="${esc(l.machine.machineId)}" class="${chosen && chosen !== l.machine.machineId ? "off" : ""}">${esc(l.name)}</span>`).join("");
  return `<div class="cm-scale" aria-hidden="true"><span>full</span><span>half</span><span>empty</span></div>
    <div class="cm-plot" tabindex="0" role="slider" aria-label="How busy, over this time" aria-valuemin="1" aria-valuemax="${n}" aria-valuenow="${n}">
      <svg viewBox="0 0 ${n} ${HIGH}" preserveAspectRatio="none" aria-hidden="true">${[100, 50, 0].map((v) => `<path class="cm-rule" d="M0 ${y(v)}H${n}"/>`).join("")}${paths}</svg>
      <i class="cm-at" hidden></i><div class="cm-card" hidden></div></div>
    <div class="cm-axis" aria-hidden="true">${ticks(times, range)}</div><div class="cm-names">${names}</div>`;
}

/** Pointing, or the arrow keys, shows one moment: its time and how busy each computer was. */
export function chartActs(el: HTMLElement, lines: Line[], range: Range, chosen: string | null): void {
  const plot = el.querySelector<HTMLElement>(".cm-plot");
  if (!plot) return;
  const n = lines[0]!.points.length;
  const at = el.querySelector<HTMLElement>(".cm-at")!,
    card = el.querySelector<HTMLElement>(".cm-card")!;
  for (const s of Array.from(el.querySelectorAll<HTMLElement>(".cm-axis span"))) s.style.left = `${Number(s.dataset["x"]) * 100}%`;
  for (const s of Array.from(el.querySelectorAll<HTMLElement>(".cm-names span"))) s.style.top = `${s.dataset["top"]}%`;
  let step = n - 1;
  const hide = (): void => {
    at.hidden = card.hidden = true;
  };
  const show = (i: number): void => {
    step = Math.max(0, Math.min(n - 1, i));
    // with many computers: the chosen one, then the busiest at that moment, and how many are left
    const rank = (l: Line): number => (l.machine.machineId === chosen ? 101 : (l.points[step]?.cpuPct ?? -1));
    const listed = lines.length > NAMES_BESIDE ? [...lines].sort((a, b) => rank(b) - rank(a)).slice(0, NAMES_BESIDE) : lines;
    const more = lines.length - listed.length;
    const rows = listed.map((l) => {
      const v = l.points[step]?.cpuPct;
      return { name: l.name, said: v === undefined ? "no report" : `${Math.round(v)}% busy` };
    });
    const time = when(lines[0]!.points[step]!.t, range);
    at.style.left = `${((step + 0.5) / n) * 100}%`;
    card.style.left = `clamp(0px, calc(${((step + 0.5) / n) * 100}% - 100px), calc(100% - 200px))`;
    card.innerHTML = `<b>${esc(time)}</b>${rows.map((r) => `<span><em>${esc(r.name)}</em>${esc(r.said)}</span>`).join("")}${more ? `<span>and ${more} more</span>` : ""}`; // standard-ok: every value goes through esc()
    at.hidden = card.hidden = false;
    plot.setAttribute("aria-valuenow", String(step + 1));
    plot.setAttribute("aria-valuetext", `${time}. ${rows.map((r) => `${r.name} ${r.said}`).join(", ")}`);
  };
  plot.onpointermove = plot.onpointerdown = (e) => {
    const r = plot.getBoundingClientRect();
    show(Math.floor(((e.clientX - r.left) / r.width) * n));
  };
  plot.onpointerleave = () => {
    if (document.activeElement !== plot) hide();
  };
  plot.onfocus = () => show(step);
  plot.onblur = hide;
  plot.onkeydown = (e) => {
    const to = ({ ArrowLeft: step - 1, ArrowRight: step + 1, Home: 0, End: n - 1 } as Record<string, number>)[e.key];
    if (to === undefined) return;
    e.preventDefault();
    show(to);
  };
}
