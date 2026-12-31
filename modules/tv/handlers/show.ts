// The slides as they are now. Every figure is asked from the numbers engine as whoever is looking: nothing is counted here.
import { ensure, managesSpace, requireMember } from "../projections.ts";
import type { Slide, TvCtx } from "../projections.ts";
import { slidesOf } from "./slides-read.ts";
import { tvService } from "../../../lib/tv-service.ts";
import { validZone } from "../../../lib/zones.ts";
import { addDays, againstName, comparedSpan, periodName, span, todayIn } from "../../../lib/period.ts";
import type { Span } from "../../../lib/period.ts";

interface Value {
  known: boolean;
  value?: number;
  currency?: string;
  ask?: string;
  why?: string;
}
interface Figure extends Value {
  keeper?: string;
  was?: number;
  wasName?: string;
  periodName?: string;
}

/** The company's name, for the top of the screen, and the zone its days are counted in. */
async function company(ctx: TvCtx): Promise<{ place: string; zone: string }> {
  const got = (await ctx.call("spaces.get", {})) as { space?: { name?: unknown; timezone?: unknown; kind?: unknown } } | undefined;
  const { name, timezone, kind } = got?.space ?? {};
  // somebody by themselves has no company: their screen is the Personal TV
  return { place: kind === "personal" ? "Personal TV" : typeof name === "string" ? name : "", zone: validZone(timezone) ? timezone : "UTC" };
}

async function ask(ctx: TvCtx, name: string, days?: Span): Promise<Value> {
  const got = (await ctx.call("numbers.value", { name, ...days })) as Value;
  return {
    known: got.known,
    ...(got.value === undefined ? {} : { value: got.value }),
    ...(got.currency === undefined ? {} : { currency: got.currency }),
    ...(got.ask === undefined ? {} : { ask: got.ask }),
    ...(got.why === undefined ? {} : { why: got.why }),
  };
}

async function figureOf(ctx: TvCtx, slide: Slide, today: string): Promise<Figure> {
  const { number, period } = slide;
  // whoever keeps the number is drawn beside it
  const got = (await ctx.call("numbers.get", { name: number })) as { number?: { meaning?: { keeper?: string } } };
  const named = got.number?.meaning?.keeper;
  // anyone may write any words as the keeper when suggesting a number: only an agent of this company is passed on to the screen
  const keeper = named && ((await ctx.call("agents.exists", { agentId: named })) as { exists: boolean }).exists ? named : undefined;
  const kept = (figure: Value): Figure => (keeper ? { ...figure, keeper } : figure);
  if (period === undefined) return kept(await ask(ctx, number!));
  const now = period === "today" ? { from: today, to: today } : span(period, today);
  const figure: Figure = kept(await ask(ctx, number!, now));
  figure.periodName = period === "today" ? "Today" : periodName(period, today);
  if (!figure.known) return figure;
  const before =
    period === "today" ? { from: addDays(today, -1), to: addDays(today, -1) } : comparedSpan(period, today, "before");
  const was = await ask(ctx, number!, before);
  if (was.known && was.value !== undefined) {
    figure.was = was.value;
    figure.wasName = period === "today" ? "yesterday" : againstName(period, today, "before");
  }
  return figure;
}

const isScreen = (ctx: TvCtx): boolean =>
  ctx.principal.kind === "service" &&
  (ctx.db.all("SELECT id FROM tv_screen WHERE paired_by IS NOT NULL") as Array<{ id: string }>).some(
    (r) => tvService(r.id) === ctx.principal.id,
  );

export async function show(ctx: TvCtx) {
  ensure(ctx.db);
  // a TV that was let in reads the slides as itself; everybody else has to work here
  if (!isScreen(ctx)) requireMember(ctx);
  const { place, zone } = await company(ctx);
  const today = todayIn(zone, ctx.now());
  const slides = [];
  for (const { id, slide } of slidesOf(ctx.db))
    slides.push({ id, ...slide, ...(slide.kind === "number" ? { figure: await figureOf(ctx, slide, today) } : {}) });
  const canChange = managesSpace(ctx);
  const screens = canChange
    ? (ctx.db.all("SELECT id FROM tv_screen WHERE paired_by IS NOT NULL ORDER BY paired_at, id") as Array<{ id: string }>).map((r) => r.id)
    : undefined;
  return { slides, today, canChange, place, ...(screens ? { screens } : {}) };
}
