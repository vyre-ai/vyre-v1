// Urgent (DESIGN-kernel L58). A notification is urgent only because code found one of five reasons in what it is, never because a caller said so and never because a model judged it. While a person is away only an urgent notification
// (and a call) reaches their phone; everything else waits in the app.
//   cost_of_waiting     an approval or an ask whose deadline falls before the person is likely back
//   broken              something is broken and still failing: an incident they own, a machine alert, a service that is down, a routine that keeps failing
//   security            a key within 24 hours of its rotation date (the host sends vault.key_expiring then)
//   person_reached_you  a person, not an agent, mentioned or called them
//   your_word           a word the person said is urgent ("Tidewater") names who it is from
// The facts about the sender (system or not, person or agent) come from the call, not from the words in it; only code that files a system kind can supply the facts a case reads (a deadline, a state, a count).
import { meOf, raise } from "../projections.ts";
import type { NotifCtx } from "../projections.ts";

export type UrgentCase = "cost_of_waiting" | "broken" | "security" | "person_reached_you" | "your_word";

const HOUR = 3_600_000;
/** When no end is known for an Away, the person is taken to be back this long from now. */
export const LIKELY_BACK_MS = 8 * HOUR;
const WAITING_KINDS: ReadonlySet<string> = new Set([
  "approval.requested",
  "answer.requested",
  "unblock.requested",
  "task.turn",
  "task.returned",
]);
const BROKEN_KINDS: ReadonlySet<string> = new Set(["incident.owned", "machine.alert"]);
const REACH_KINDS: ReadonlySet<string> = new Set(["mention", "call.incoming"]);
const REPEATED_FAILURES = 3;

export interface UrgentFacts {
  kind: string;
  /** Vyre itself or module code filed it, so the facts in `data` are its own. */
  fromSystem: boolean;
  /** Who made the call when it is not the system. */
  callerKind: string;
  data: Readonly<Record<string, unknown>>;
  /** When waiting starts to cost: the hold's own expiry, set by the code that files an ask from the task (never read from the words of a call). */
  costsBy: number | undefined;
  /** The person or agent a message came from, from the stored message (data.fromId, data.agentId), never from a claim of the sender about its own kind. */
  fromId: string | undefined;
  now: number;
  /** When the person's Away ends, when it has an end. */
  awayUntil: number | undefined;
  /** The words the person said are urgent, lower case. */
  words: readonly string[];
}

const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

export function urgentCase(f: UrgentFacts): UrgentCase | undefined {
  const d = f.data;
  if (f.fromSystem) {
    const costsBy = f.costsBy;
    const back = f.awayUntil ?? f.now + LIKELY_BACK_MS;
    if (WAITING_KINDS.has(f.kind) && costsBy !== undefined && costsBy <= back) return "cost_of_waiting";
    if (
      BROKEN_KINDS.has(f.kind) ||
      (f.kind === "health.degraded" && d["state"] === "down") ||
      (f.kind === "run.failed" && (num(d["failures"]) ?? 0) >= REPEATED_FAILURES)
    )
      return "broken";
    // the host sends vault.key_expiring to the owner only when a key is within 24 hours of its rotation date, so the kind itself is the fact; no agent or person can send it (it is not a kind a caller may send)
    if (f.kind === "vault.key_expiring") return "security";
  }
  if (REACH_KINDS.has(f.kind) && (f.fromSystem ? f.fromId?.startsWith("usr_") === true && d["agentId"] === undefined : f.callerKind === "person"))
    return "person_reached_you";
  // a word names who it is from: the name code set for the sender, never a title or a body that anyone could have written
  const from = typeof d["from"] === "string" ? d["from"] : "";
  const hay = from.toLowerCase();
  if (f.words.some((w) => hay.includes(w))) return "your_word";
  return undefined;
}

// ---- the person's own words ----

const MAX_WORDS = 20;
const MAX_WORD = 60;

export function wordsOf(ctx: Pick<NotifCtx, "db">, person: string): string[] {
  const r = ctx.db.all("SELECT words FROM notifications_urgent_words WHERE person = ?", person)[0] as
    | { words: string }
    | undefined;
  if (!r) return [];
  try {
    const v = JSON.parse(r.words) as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

export async function wordsGet(ctx: NotifCtx): Promise<{ words: string[] }> {
  return { words: wordsOf(ctx, meOf(ctx)) };
}

export async function wordsSet(ctx: NotifCtx, input: { words: string[] }): Promise<{ words: string[] }> {
  const me = meOf(ctx);
  const words = [...new Set(input.words.map((w) => w.trim().toLowerCase()).filter((w) => w !== ""))];
  if (words.length > MAX_WORDS) raise(ctx, "validation.bad_input", `Name at most ${MAX_WORDS} words.`);
  if (words.some((w) => w.length < 2 || w.length > MAX_WORD))
    raise(ctx, "validation.bad_input", `A word is 2 to ${MAX_WORD} letters.`);
  ctx.db.run(
    "INSERT INTO notifications_urgent_words (person, words) VALUES (?, ?) ON CONFLICT(person) DO UPDATE SET words = excluded.words",
    me,
    JSON.stringify(words),
  );
  ctx.emit("notification.rules_changed", `entity/${me}`, { person: me, fields: ["urgentWords"] }, { vis: "owner" });
  return { words };
}
