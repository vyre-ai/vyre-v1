// Send by itself (TRUST-2.0 "Sending by itself"): after two sends a person let go as written, to the same one recipient from the same sender, from the same agent in the same chat, the card can offer to send without asking.
// The count is read from the holds themselves: an edit, a no or a lapse in between starts it again. "Keep asking" is a row of its own (kind 'keep'), which lets nothing through and only ends the offer.
import { plainOnly, senderOf, targetsOf } from "../../../lib/grants.ts";
import { outwardOf } from "../../../lib/outward.ts";
import type { GateCtx, Hold } from "../projections.ts";

/** How long "Keep asking" ends the offer in that chat. */
export const KEEP_DAYS = 30;

export interface SendOffer {
  agentId: string;
  threadId: string;
  act: "send" | "post";
  target: string;
  /** The mailbox or number it is sent from: the yes holds for that one alone. */
  sender?: string;
}

function oneTarget(cap: string, input: unknown): string | undefined {
  if (!outwardOf(cap, input)) return undefined;
  const to = targetsOf(input);
  return to.length === 1 && !to[0]!.includes("*") ? to[0] : undefined;
}

/** The offer to make after this yes, to the person who gave it; undefined when there is none. */
export function offerAfter(ctx: GateCtx, h: Hold): SendOffer | undefined {
  // only to the person the agent works for: a rule somebody else made would let nothing through
  if (h.state !== "approved" || h.principal.kind !== "agent" || !h.threadId || (h.act !== "send" && h.act !== "post")) return undefined;
  if (ctx.principal.kind !== "person" || h.decidedBy !== ctx.principal.id || h.actingFor !== ctx.principal.id) return undefined;
  const target = oneTarget(h.capName, h.input);
  // a yes would not let this one go: nothing to offer
  if (target === undefined || !plainOnly(h.capName, h.input)) return undefined;
  const sender = senderOf(h.input);
  const answered = ctx.db.all(
    "SELECT id, state, cap_name, input, edited FROM gate_holds WHERE principal_kind = 'agent' AND principal_id = ? AND thread_id = ? AND act = ? AND state IN ('approved', 'denied', 'expired') ORDER BY decided_at DESC, rowid DESC",
    h.principal.id,
    h.threadId,
    h.act,
  ) as unknown as { id: string; state: string; cap_name: string; input: string; edited: number | null }[];
  const toThem = answered
    .filter((r) => {
      const past: unknown = JSON.parse(r.input);
      return oneTarget(r.cap_name, past) === target && senderOf(past) === sender;
    })
    .slice(0, 2);
  if (toThem.length < 2 || toThem[0]!.id !== h.id || toThem.some((r) => r.state !== "approved" || r.edited === 1)) return undefined;
  // a rule that already covers it, or their "Keep asking" for this chat
  const settled = ctx.db.all(
    "SELECT 1 AS x FROM gate_grants WHERE person = ? AND act = ? AND expires_at > ? AND agent_id = ? AND ((kind = 'keep' AND thread_id = ? AND target = ?) OR (kind = 'always' AND (thread_id IS NULL OR thread_id = ?) AND (target = '*' OR (target = ? AND COALESCE(sender, '') = ?))))",
    ctx.principal.id,
    h.act,
    ctx.now(),
    h.principal.id,
    h.threadId,
    target,
    h.threadId,
    target,
    sender,
  );
  return settled.length > 0 ? undefined : { agentId: h.principal.id, threadId: h.threadId, act: h.act, target, ...(sender ? { sender } : {}) };
}
