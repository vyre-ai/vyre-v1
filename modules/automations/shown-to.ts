// Everyone who may open an Automation reads the words in it. So an agent does not write in one, or bring somebody to one, when what it read is closed to one of them. A person's own press is theirs.
import { peekReads, readPlace } from "../../host/src/seams/answer-reads.ts";
import { anyClosed, closedDetails, everyoneIn, membersIn, notOpen, theirsToGive } from "../../lib/closed-words.ts";
import { heldReads, onThePage, versionWritten } from "./authors.ts";
import type { Written } from "./authors.ts";
import { raise } from "./projections.ts";
import type { AutoCtx, Automation } from "./projections.ts";

const refuse = (ctx: AutoCtx, what: string, mayAsk = false): never => raise(ctx, "validation.precondition_failed", notOpen(what), closedDetails(mayAsk));

/** Everyone who may open it; null while that is not known. */
export function viewersOf(ctx: AutoCtx, a: Automation): string[] | null {
  const all = everyoneIn(ctx);
  const { mayAll } = ctx;
  if (!all || !mayAll) return null;
  const sees = all.filter((p) => mayAll.call(ctx, [p], { perm: null, level: "view" }, { type: "automation", id: a.id }));
  return [...new Set([a.ownerId, ...a.followers.filter((f) => f.startsWith("usr_")), ...sees])];
}

/** Before an agent writes in an Automation: what it read in this chat is open to everyone who may open that. `a` is the Automation, or the owner of a new one. */
export async function refuseClosedWords(ctx: AutoCtx, a: Automation | string): Promise<void> {
  const place = readPlace(ctx);
  if (ctx.principal.kind !== "agent" || ctx.actingFor === undefined || place === undefined) return;
  const own = typeof a === "string" ? undefined : a.id;
  const reads = peekReads(place, ctx.principal.id, ctx.actingFor).filter((r) => own === undefined || r.type !== "automation" || r.id !== own);
  if (reads.length === 0) return;
  const people = typeof a === "string" ? [a] : viewersOf(ctx, a);
  if (await anyClosed(ctx, reads, people, ctx.actingFor)) refuse(ctx, "who can open this automation, so it was not saved", await theirsToGive(ctx, reads, ctx.actingFor));
}

/** The name of a folder is read by the whole company, whatever is in it. */
export async function refuseClosedFolder(ctx: AutoCtx): Promise<void> {
  const place = readPlace(ctx);
  if (ctx.principal.kind !== "agent" || ctx.actingFor === undefined || place === undefined) return;
  const reads = peekReads(place, ctx.principal.id, ctx.actingFor);
  if (await anyClosed(ctx, reads, membersIn(ctx), ctx.actingFor)) refuse(ctx, "in the company, and everyone sees the names of folders, so it was not saved", await theirsToGive(ctx, reads, ctx.actingFor));
}

async function refuseHeld(ctx: AutoCtx, written: readonly Written[], people: readonly string[] | null, what: string): Promise<void> {
  for (const r of heldReads(written)) if (await anyClosed(ctx, [r], people, r.person)) refuse(ctx, what);
}

/** Before an agent brings somebody to an Automation: they may open what the agents that wrote in it had read, unless a person it was read for said yes to those words. */
export async function refuseClosedReader(ctx: AutoCtx, a: Automation, who: string | "everyone"): Promise<void> {
  if (ctx.principal.kind !== "agent") return;
  const people = who === "everyone" ? membersIn(ctx) : who.startsWith("usr_") ? [who] : null;
  await refuseHeld(ctx, onThePage(ctx.db, a.id, a.version), people, "who would get to see this automation, so nobody was added");
}

/** Before an agent saves an Automation as a template, which the whole company sees. */
export async function refuseClosedTemplate(ctx: AutoCtx, a: Automation): Promise<void> {
  if (ctx.principal.kind !== "agent" || ctx.callerCap !== "templates.save") return;
  await refuseHeld(ctx, versionWritten(ctx.db, a.id, a.version), membersIn(ctx), "in the company, so no template was saved");
}
