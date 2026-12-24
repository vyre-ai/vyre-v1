// When a plan will run, in words: the one reading for the question the Gate writes and for the cards that show it. Pure, so the server and both screens say the same.
import { cronWords } from "./flow-sentence.ts";
import { MAX_CRON, clockName, routineZone, tidyCron } from "./routine-cron.ts";
import { visibleText } from "./visible-text.ts";

export interface Later {
  at?: number;
  cron?: string;
  tz?: string;
}
/** A time the planned call carries itself: a letter that is queued now and sent later. */
export interface OwnTime {
  kind: "at" | "online";
  at?: number;
}

/** "every Monday at 9 am Pakistan Time". A pattern with no words is shown as it is, never hidden. */
export function repeatWords(l: Later, now: number): string {
  const cron = tidyCron(l.cron ?? "");
  const tz = l.tz ?? "UTC";
  const zone = routineZone(tz) ? clockName(tz, now) : visibleText(tz, 60);
  const words = cronWords(cron);
  return words.startsWith("On a schedule")
    ? `on the schedule ${visibleText(cron, MAX_CRON)} (${zone})${words.slice("On a schedule".length)}`
    : `${words.charAt(0).toLowerCase()}${words.slice(1)} ${zone}`;
}

/** The card's line. `say` writes a moment in the reader's own words; `sends` is whether something leaves. Both times are said when the call has its own. */
export function planLine(l: Later, own: OwnTime | undefined, say: (at: number) => string, now: number, sends: boolean): string {
  const when = l.cron !== undefined ? repeatWords(l, now) : l.at !== undefined ? `at ${say(l.at)}` : "later";
  const then = own?.kind === "online" ? "when they are next online" : own?.at !== undefined && own.at !== l.at ? `at ${say(own.at)}` : undefined;
  if (then === undefined) return `${sends ? "Sends" : "Happens"} ${when}`;
  return `Starts ${when}. ${l.cron !== undefined ? "Each one is sent" : "It is then sent"} ${then}`;
}
