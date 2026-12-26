// The facts a Home tile draws from, taken out of one goals.list line. A fact the server did not send stays absent.
import { unitOf } from "./measure.ts";
import type { Project } from "./types.ts";
import { num, rec, str, type Rec } from "./util.ts";

export function tileFacts(g: Rec, p: Rec, hasNumber: boolean): Partial<Project> {
  const f = rec(g.finish);
  const readings = (Array.isArray(g.trend) ? g.trend : [])
    .map(rec)
    .filter((r) => typeof r.at === "number" && typeof r.value === "number")
    .map((r) => ({ at: r.at as number, value: r.value as number }));
  const s = rec(g.stops);
  return {
    ...(str(g.status) ? { status: str(g.status) } : {}),
    ...(typeof g.from === "number" ? { from: g.from } : {}),
    ...(typeof g.deadline === "number" ? { to: g.deadline } : {}),
    ...(hasNumber
      ? {
          ...(readings.length ? { readings } : {}),
          ...(typeof p.start === "number" ? { start: p.start } : {}),
          ...(str(f.direction) === "down" ? { down: true } : {}),
          unit: unitOf({ value: p.value as number, target: p.target as number, unit: str(f.unit), words: `${str(f.line)}\n${str(g.title)}` }),
        }
      : {}),
    ...(num(s.total) >= 2 ? { stops: { done: num(s.done), total: num(s.total), what: s.what === "stages" ? ("stages" as const) : ("tasks" as const), ...(str(s.now) ? { now: str(s.now) } : {}) } } : {}),
    ...(Array.isArray(g.days) && g.days.length === 14 ? { days: g.days.map(num) } : {}),
  };
}
