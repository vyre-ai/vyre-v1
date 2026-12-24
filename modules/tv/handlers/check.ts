// A slide has to say enough to be drawn. What it says is kept as data only, with empty words left out.
import { raise } from "../projections.ts";
import type { Slide, TvCtx } from "../projections.ts";

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const realDay = (d: string): boolean => DAY.test(d) && !Number.isNaN(Date.parse(d)) && new Date(d).toISOString().startsWith(d);

/** The most places a row can show and still be counted across a room. */
const PLACES = 20;

export function checkSlide(ctx: TvCtx, input: Slide): Slide {
  const bad = (why: string): never => raise(ctx, "validation.precondition_failed", why);
  const slide = Object.fromEntries(
    Object.entries(input)
      .map(([k, v]) => [k, typeof v === "string" ? v.trim() : v])
      .filter(([, v]) => v !== "" && v !== undefined),
  ) as unknown as Slide;
  for (const d of [slide.date, slide.by]) if (d !== undefined && !realDay(d)) bad(`"${d}" is not a day. Write it as 2026-12-01.`);
  if (slide.kind === "number" && !slide.number) bad("Say which number this slide shows.");
  if (slide.kind === "text" && !slide.text) bad("Say what this slide should say.");
  if (slide.kind === "countdown" && !slide.date) bad("Say which day it counts down to.");
  if (slide.as === "bar" && slide.goal === undefined) bad("A bar needs a goal.");
  if (slide.as === "places" && (slide.goal === undefined || !Number.isInteger(slide.goal) || slide.goal > PLACES))
    bad(`Circles need a goal of ${PLACES} or less.`);
  return slide;
}
