// Who may read what a request for a yes says. It carries what would be sent or kept, so being allowed to open the task is not enough: an admin sees that a request waits, and reads it only when it is also theirs to decide.
import { isTrustedService } from "../../lib/trust.ts";
import { asksYes, seated, whoIs } from "./projections.ts";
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
