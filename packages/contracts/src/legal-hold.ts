// Legal hold: the one question every delete for good asks right before it deletes. Holds are kept by governance, so a module tells it what is about to go and what that is under (the folders above a file, who
// owns it), and governance answers which of them are held. If the answer cannot be read the error goes on to the caller and nothing is deleted.
// DECISION: a Space without governance has no holds, so there the answer is "none". Any other failure stops the delete.
import { ERROR_CODES, VyreErr, vyreErrorOf } from "./errors.ts";

export interface HoldItem {
  id: string;
  /** What a hold may be on instead of the thing itself: a folder above it, its channel, the person who owns it. */
  under?: readonly string[];
}
export interface HoldAnswer {
  held: ReadonlySet<string>;
  /** An owner is erasing a person's data and gave a written reason: that one erase goes on. */
  overridden: boolean;
}
interface HoldCtx {
  trace: { traceId: string };
  call?(cap: string, input: unknown): Promise<unknown>;
}
const ASK = "host.hook.call.governance.on_hold";

export async function heldAmong(ctx: HoldCtx, items: readonly HoldItem[]): Promise<HoldAnswer> {
  if (items.length === 0) return { held: new Set(), overridden: false };
  if (!ctx.call) throw new Error("Legal holds could not be read, so nothing was deleted.");
  let out: { held?: unknown; overridden?: unknown } | null;
  try {
    out = (await ctx.call(ASK, { input: { items } })) as typeof out;
  } catch (e) {
    if (vyreErrorOf(e)?.code === "validation.unknown_capability") return { held: new Set(), overridden: false };
    throw e;
  }
  if (!out || !Array.isArray(out.held)) throw new Error("Legal holds could not be read, so nothing was deleted.");
  return { held: new Set(out.held.map(String)), overridden: out.overridden === true };
}

/** Ask another module whether one of its things is held (its host call `<module>.held`). A module that is not in this Space holds nothing; an answer that says neither yes nor no counts as held. */
export async function askHeld(ctx: HoldCtx, call: string, input: Record<string, unknown>): Promise<boolean> {
  if (!ctx.call) throw new Error("Legal holds could not be read, so nothing was deleted.");
  try {
    return ((await ctx.call(`host.hook.call.${call}`, { input })) as { held?: unknown } | null)?.held !== false;
  } catch (e) {
    if (vyreErrorOf(e)?.code === "validation.unknown_capability") return false;
    throw e;
  }
}

/** The refusal, in the same words everywhere: `what` is the thing a person tried to delete, `not` what they may not do with it. */
export function onHold(ctx: HoldCtx, what: string, not = "deleted"): never {
  const def = ERROR_CODES.find((e) => e.code === "permission.on_hold")!;
  throw new VyreErr({
    code: def.code,
    message: `This ${what} is on legal hold and can't be ${not}`,
    retryable: def.retryable,
    traceId: ctx.trace.traceId,
    next: [{ kind: "contact_admin", label: "Ask an admin to lift the hold" }],
  });
}

/** Ask, and refuse when any of them is held. */
export async function refuseHeld(ctx: HoldCtx, items: readonly HoldItem[], what: string): Promise<void> {
  if ((await heldAmong(ctx, items)).held.size > 0) onHold(ctx, what);
}
