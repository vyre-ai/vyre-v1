// Reading for the page: the layout, the numbers there are, and each figure for the period and for the time before.
import type { SurfaceData } from "../surface.ts";
import { addDays, comparedSpan, daysIn, span } from "../../../../lib/period.ts";
import type { Span } from "../../../../lib/period.ts";
import { keyOf } from "./model.ts";
import type { Value } from "./queries.ts";
import type { View } from "./render.ts";

const failed = (e: unknown): Value => ({ known: false, why: (e as { sentence?: string } | null)?.sentence ?? "This number did not load." });

/** A number the company has no meaning for is asked by the person's own meaning; a shared one always answers the company's. */
const own = (v: View, name: string): boolean => !v.numbers.some((n) => keyOf(n.name) === keyOf(name) && n.meaning);

export async function readValue(data: SurfaceData, name: string, s: Span, mine = false): Promise<Value> {
  return data.get("dashboard.value", { name, from: s.from, to: s.to, ...(mine ? { mine } : {}) }).then(
    (v) => (v as Value | null) ?? { known: false, why: "This number cannot be read yet." },
    failed,
  );
}

/** Every figure on the page, for the period and for what it is compared with. */
export async function readFigures(data: SurfaceData, v: View): Promise<{ now: Map<string, Value>; was: Map<string, Value> }> {
  const now = new Map<string, Value>();
  const was = new Map<string, Value>();
  const here = span(v.period, v.today);
  const there = comparedSpan(v.period, v.today, v.against);
  await Promise.all(
    v.page.items.map(async (i) => {
      const [a, b] = await Promise.all([readValue(data, i.name, here, own(v, i.name)), readValue(data, i.name, there, own(v, i.name))]);
      now.set(keyOf(i.name), a);
      was.set(keyOf(i.name), b);
    }),
  );
  return { now, was };
}

/** The line behind one number: the same question asked up to successive days. Days the engine cannot answer are left out. */
export async function readTrend(data: SurfaceData, name: string, v: View): Promise<{ now: number[]; was: number[] }> {
  const line = async (s: Span): Promise<number[]> => {
    const len = daysIn(s);
    const steps = Math.min(12, len);
    const got = await Promise.all(
      Array.from({ length: steps }, (_, i) => readValue(data, name, { from: s.from, to: addDays(s.from, Math.ceil(((i + 1) * len) / steps) - 1) }, own(v, name))),
    );
    return got.flatMap((x) => (x.known && x.value !== undefined ? [x.value] : []));
  };
  const [a, b] = await Promise.all([line(span(v.period, v.today)), line(comparedSpan(v.period, v.today, v.against))]);
  return { now: a, was: b };
}
