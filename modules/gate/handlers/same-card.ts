// An agent that asks for the same message again gets the card that already waits. Two cards for one message would send it twice when both are pressed.
import { oneAtATime } from "../../../lib/one-at-a-time.ts";
import { holdsWhere, sha } from "../projections.ts";
import type { Db, GateCtx, Hold } from "../projections.ts";

const SENDS: ReadonlySet<string> = new Set(["send", "post"]);

const wordsOf = (input: unknown): Promise<string> => {
  const { idempotencyKey: _once, ...rest } = (input ?? {}) as Record<string, unknown>;
  return sha(rest);
};

/** One agent parks one call at a time: a second ask that comes while the first card is still being made finds it. */
export function inTurn<T>(ctx: GateCtx, input: unknown, work: () => Promise<T>): Promise<T> {
  const who = (input as { principal?: { kind?: string; id?: string } } | null)?.principal;
  return who?.kind === "agent" ? oneAtATime(`gate.park:${ctx.space}:${who.id}`, work) : work();
}

/** The open card that says exactly what this new one would say, to the same person, under the same rule. Anything that differs, or a Run that waits for its own answer, gets a card of its own. */
export async function sameCard(db: Db, hold: Hold): Promise<Hold | undefined> {
  if (!SENDS.has(hold.act) || hold.principal.kind !== "agent" || hold.runId || hold.step || !hold.threadId) return undefined;
  const words = await wordsOf(hold.input);
  const shown = (h: Hold): string => JSON.stringify([h.actingFor, h.act, h.capVersion, h.summary, h.approver, h.rule, h.stands]);
  const open = holdsWhere(db, "state = 'held' AND cap_name = ? AND principal_id = ? AND thread_id = ? AND expires_at > ?", hold.capName, hold.principal.id, hold.threadId, hold.createdAt);
  for (const h of open)
    if (h.taskId !== "" && !h.runId && !h.step && !h.askedBy && shown(h) === shown(hold) && (await wordsOf(h.input)) === words) return h;
  return undefined;
}
