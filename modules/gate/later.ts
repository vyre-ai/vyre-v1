// A held plan to do something later (scheduler.schedule of a plain call) is asked about as the thing itself: what will be run, to whom, with which words, and when. Only the card reads it this way;
// the hold keeps the exact call, so a yes runs what was held. The card carries no holdId: the words of a plan cannot be rewritten from it.
import { repeatWords, type Later as When } from "../../lib/later-words.ts";
import { previewBlocks } from "./projections.ts";
import type { ActDef } from "./projections.ts";

export interface Later extends When {
  cap: string;
  input: unknown;
}

const rec = (v: unknown): Record<string, unknown> => (v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

export function laterOf(capName: string, input: unknown): Later | undefined {
  const i = rec(input);
  if (capName !== "scheduler.schedule" || (i.kind !== undefined && i.kind !== "call") || typeof i.cap !== "string" || !i.cap) return undefined;
  const when = rec(i.when);
  return {
    cap: i.cap,
    input: i.input ?? {},
    ...(typeof when.at === "number" ? { at: when.at } : {}),
    ...(typeof when.cron === "string" ? { cron: when.cron, ...(typeof when.tz === "string" ? { tz: when.tz } : {}) } : {}),
  };
}

/** A day and month this far off could be any year's, so the year is said. */
const YEAR_SAID_AFTER = 300 * 86_400_000;

/** A moment by the clock of the person who reads it (UTC, and said so, when none is set). */
export function clockWords(at: number, now: number, zone?: string): string {
  const d = new Date(at);
  const say = (timeZone: string): string =>
    new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", ...(Math.abs(d.getTime() - now) > YEAR_SAID_AFTER ? { year: "numeric" as const } : {}), hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone })
      .format(d)
      .replace(/^(\w+),? /, "$1 ")
      .replace(" at ", ", ");
  try {
    return zone ? say(zone) : `${say("UTC")} UTC`;
  } catch {
    return `${say("UTC")} UTC`;
  }
}

/** What follows the sentence: the time in the zone of the person asked (UTC, and said so, when none is set). */
export function laterWords(l: Later, now: number, zone?: string): string {
  if (l.cron !== undefined) return `, ${repeatWords(l, now)}`;
  const d = new Date(l.at ?? NaN);
  if (Number.isNaN(d.getTime())) return ", later";
  return `, later (${clockWords(l.at ?? NaN, now, zone)})`;
}

/** The card's blocks. For a plan they are those of the call it will make, marked with when. */
export function cardBlocks(...args: Parameters<typeof previewBlocks>): ReturnType<typeof previewBlocks> {
  const [a, capName, input, edited, , names, possiblySent, unnamed] = args;
  const l = laterOf(capName, input);
  if (!l) return previewBlocks(...args);
  const blocks = previewBlocks(a as ActDef, l.cap, l.input, edited, undefined, names, possiblySent, unnamed);
  const data = blocks[0]!.data as Record<string, unknown>;
  data.later = { ...(l.at !== undefined ? { at: l.at } : {}), ...(l.cron !== undefined ? { cron: l.cron, ...(l.tz ? { tz: l.tz } : {}) } : {}) };
  const outward = data.outward as Record<string, unknown> | undefined;
  // a time the call carries itself stays: the card says both (lib/later-words.ts)
  if (outward && l.at !== undefined && !outward.schedule) outward.schedule = { kind: "at", at: l.at };
  return blocks;
}
