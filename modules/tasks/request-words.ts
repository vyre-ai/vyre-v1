// Who may read what a request for a yes says. It carries what would be sent or kept, so being allowed to open the task is not enough: an admin sees that a request waits, and reads it only when it is also theirs to decide.
import { isTrustedService } from "../../lib/trust.ts";
import { actionableByMe, asksYes, raise, seated, whoIs } from "./projections.ts";
import { REQUEST_NOTE } from "./handlers/resume.ts";
import type { Task, TasksCtx, Who } from "./projections.ts";

export const PRIVATE_TITLE = "A private request";
/** The title of the chat of a request for a yes. */
export const REQUEST_CHAT = "A request that waits for a yes";
/** The note the Gate leaves on a request only the person it was asked of decides. */
export const GATE_PERSON_ONLY = "gate.person_only";
const SLOTS = ["assigned", "reviewer", "approver"] as const;

/** Is the request about this one: in a slot of it, in the group or role of a slot, or let into this one task by name (who asks, and who it is asked for)? Making it or following it is not enough. */
function about(ctx: TasksCtx, t: Task, id: string, who: Who): boolean {
  if (t.takenBy === id || t.createdFor === id || SLOTS.some((s) => t[s]?.id === id)) return true;
  if (SLOTS.some((s) => { const a = t[s]; return a !== undefined && seated(ctx, t, a, who); })) return true;
  return ctx.namedOn?.(t.id, id) === true;
}

/** May the caller read the words of this task? Every task but a request for a yes: yes, whoever may open it. */
export function knowsWords(ctx: TasksCtx, t: Task): boolean {
  const who = whoIs(ctx);
  if (!asksYes(t) || isTrustedService(who)) return true;
  // whoever may decide it reads it first (modules/gate decides); a request only its person decides is nobody else's to read
  if (t.source?.kind === "gate" && t.workingNotes[GATE_PERSON_ONLY] !== "1" && ctx.authorize?.({ perm: null, level: "manage" }, { type: "task", id: t.id }).effect === "allow") return true;
  if (!about(ctx, t, who.id, who)) return false;
  // an agent reads for the person it acts for, so it is theirs as well
  return who.actingFor === undefined || who.actingFor === who.id || about(ctx, t, who.actingFor, { id: who.actingFor, kind: "person" });
}

/** The title the caller may read. */
export const titleFor = (ctx: TasksCtx, t: Task): string => (knowsWords(ctx, t) ? t.title : PRIVATE_TITLE);

/** The row without its words: that it is there, whose it is, how far it is and when. */
export function withoutWords(row: Record<string, unknown>): Record<string, unknown> {
  const { digest: _d, summary: _s, why: _w, recordId: _r, doneWhen: _o, ...rest } = row;
  const notes = (row["workingNotes"] ?? {}) as Record<string, string>;
  const only = notes[GATE_PERSON_ONLY];
  return { ...rest, title: PRIVATE_TITLE, blocks: [], actions: [], fileIds: [], labels: [], ...(row["fields"] === undefined ? {} : { fields: {} }), workingNotes: only === undefined ? {} : { [GATE_PERSON_ONLY]: only } };
}

/** The request to remember something for more people that this task stands for (modules/memory, memory.promote), also when it stands in a chat. */
export function promotionOf(t: Task): string | undefined {
  const id = t.source?.kind === "manual" ? t.source.id : t.workingNotes[REQUEST_NOTE];
  return id?.startsWith("prm_") === true ? id : undefined;
}

/** Only the one such a request waits on passes it on: whoever could give it to themselves would read it, and decide it in somebody's place. An agent never does. */
export function guardPromotion(ctx: TasksCtx, t: Task): void {
  if (promotionOf(t) === undefined || isTrustedService(ctx.principal)) return;
  if (ctx.principal.kind !== "person" || !actionableByMe(ctx, t))
    raise(ctx, "validation.precondition_failed", "Only the person this waits for can hand it on.", { reason: "wrong_actor" });
}

/** A no to such a request. One that is gone, or that ended without a yes, has nothing left to refuse: the no then only puts the card away. Every other refusal is told, and the card stays. */
export async function denyPromotion(ctx: TasksCtx, promotionId: string, note: string): Promise<void> {
  try {
    await ctx.call?.("memory.promotion.reject", { promotionId, ...(note === "" ? {} : { note }) });
  } catch (e) {
    const said = (e as { error?: { code?: string; details?: { status?: string; promotionId?: string } } }).error;
    const over = said?.details?.promotionId === promotionId || said?.details?.status === "rejected";
    if (said?.code !== "validation.bad_input" || !over) throw e;
  }
}
