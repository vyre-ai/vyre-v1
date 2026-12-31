// The card for work an agent stopped on: its chat, when it stopped, and its words without a count of minutes (cards made before 2.0 beta 18 carry one).
import { dayWord } from "../../../../lib/zones.ts";
import { ago } from "../ago.ts";
import { rec, str, type Rec } from "./util.ts";

const COUNTED = /stopped (\d+) minutes ago/;

export function stoppedOf(t: Rec): { see?: string; stoppedAt?: number; detail?: string } {
  if (str(t.kind) !== "unblock") return {};
  const notes = rec(t.workingNotes);
  const see = str(notes.thread);
  const summary = str(t.summary);
  const counted = COUNTED.exec(summary);
  const noted = Number(str(notes["baton.stopped_at"]) || Number.NaN);
  const stoppedAt = Number.isFinite(noted) ? noted : counted && typeof t.createdAt === "number" ? t.createdAt - Number(counted[1]) * 60_000 : undefined;
  return {
    ...(see ? { see } : {}),
    ...(stoppedAt === undefined ? {} : { stoppedAt }),
    ...(counted ? { detail: summary.replace(COUNTED, "stopped").replace("Read the chat to see why", "Open the chat to see why") } : {}),
  };
}

/** "Stopped 5 min ago", "Stopped yesterday", "Stopped Monday". */
export function stoppedSaid(at: number, now: number, zone: string): string {
  const day = dayWord(at, now, zone);
  if (day === "Today") return now - at < 60_000 ? "Stopped just now" : `Stopped ${ago(at, now, { short: true })} ago`;
  return `Stopped ${day === "Yesterday" ? "yesterday" : day}`;
}
