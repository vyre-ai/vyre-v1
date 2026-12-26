// What a card says beside a goal's number: the number in its unit, and what it is measured against. The unit is the goal's own, or the one that stands next to the
// target in the person's sentence; with neither, the plain number is shown. Nothing here decides what a number means.

export interface Measured {
  value: number;
  target: number;
  start?: number | undefined;
  direction?: string | undefined;
  unit?: string | undefined;
  /** The finish line and the title, as the person wrote them. */
  words?: string | undefined;
}

export type Unit = "money" | "percent" | "hours" | "minutes" | "plain";

const UNITS: Array<[RegExp, Unit]> = [
  [/^(\$|usd|dollars?)$/i, "money"],
  [/^(%|percent)$/i, "percent"],
  [/^(h|hrs?|hours?)$/i, "hours"],
  [/^(min|mins|minutes?)$/i, "minutes"],
];

export function unitOf(m: Measured): Unit {
  const own = (m.unit ?? "").trim();
  if (own) return UNITS.find(([re]) => re.test(own))?.[1] ?? "plain";
  const t = String(m.target).replace(".", "\\.");
  const said = (m.words ?? "").replace(/(\d),(?=\d{3})/g, "$1");
  if (new RegExp(`\\$${t}(?![\\d]|\\.\\d)`).test(said)) return "money";
  const after = (suffix: string): boolean => new RegExp(`(?<![\\d.$])${t}\\s?(?:${suffix})(?![a-z])`, "i").test(said);
  if (after("%|percent")) return "percent";
  if (after("h|hrs?|hours?")) return "hours";
  if (after("min|mins|minutes?")) return "minutes";
  return "plain";
}

function duration(minutes: number): string {
  const all = Math.round(minutes);
  const h = Math.floor(all / 60);
  const rest = all % 60;
  if (!h) return `${rest} min`;
  return rest ? `${h} h ${String(rest).padStart(2, "0")}` : `${h} h`;
}

const grouped = (v: number): string => v.toLocaleString("en-US", { maximumFractionDigits: 2 });

/** A value of a goal's number as the card says it: $40, 12%, 1 h 40. */
export function written(v: number, unit: Unit): string {
  if (unit === "money") return `${v < 0 ? "-" : ""}$${grouped(Math.abs(v))}`;
  if (unit === "percent") return `${grouped(v)}%`;
  if (unit === "hours") return duration(v * 60);
  if (unit === "minutes") return duration(v);
  return String(v);
}

export function measureOf(m: Measured): { num: string; of: string } {
  const unit = unitOf(m);
  const num = written(m.value, unit);
  /* counted down to nothing: "7 of 0" would say nothing */
  if (m.target === 0 && m.direction !== "up") return { num, of: "left" };
  if (m.direction !== "down") return { num, of: `of ${written(m.target, unit)}` };
  /* less is better: "of 40" would read as a part of a whole */
  return { num, of: m.start !== undefined && m.start !== m.value ? `was ${written(m.start, unit)}` : `under ${written(m.target, unit)}` };
}
