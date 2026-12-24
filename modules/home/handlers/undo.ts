// home.undo_item: Undo on one item of my While you were away digest, through the decision's own undo. A surface cannot call a capability by a name it is handed, and nor should this: a digest is written by an assistant, so the
// undo it carries is data from outside. Two things hold it down:
//   at write      undoBoundToRun keeps an item's undo only when it is runs.undo for one run, names that run as the item's subject, and drops every other field; anything else is stripped before the digest is stored
//   at press      the undo runs only for the run the item is bound to, with an input made here from that run's id alone, and only for a person
import { findDigest, me, raise } from "../projections.ts";
import type { DigestItem, HomeCtx } from "../projections.ts";

const RUN_ID = /^run_[a-z0-9]+$/;

/** The run an item's undo is bound to: the undo must be runs.undo, name a well-formed run, and the item's subject (when it has one) must be that same run. */
export function boundRun(item: Pick<DigestItem, "undo" | "subject">): string | undefined {
  const u = item.undo;
  if (!u || u.cap !== "runs.undo") return undefined;
  const runId = (u.input as { runId?: unknown } | null | undefined)?.runId;
  if (typeof runId !== "string" || !RUN_ID.test(runId)) return undefined;
  if (item.subject !== undefined && !(item.subject.type === "run" && item.subject.id === runId)) return undefined;
  return runId;
}

/** An item as it is stored: its undo, when there is one it may keep, bound to its run; no undo at all otherwise. */
export function undoBoundToRun(item: DigestItem): DigestItem {
  const runId = boundRun(item);
  const { undo: _dropped, ...rest } = item;
  void _dropped;
  return runId === undefined ? rest : { ...rest, subject: { type: "run", id: runId }, undo: { cap: "runs.undo", input: { runId } } };
}

export async function undoItem(
  ctx: HomeCtx,
  input: { digestId: string; index: number },
): Promise<{ undone: boolean; result?: unknown }> {
  // a person presses Undo: never an agent, nor a service, whoever it acts for
  if (ctx.principal.kind !== "person") raise(ctx, "permission.role_lacks_permission", "Only a person undoes an item of their digest.");
  const d = findDigest(ctx.db, input.digestId);
  // another person's digest is the same answer as one that is not there
  if (!d || d.person !== me(ctx)) raise(ctx, "validation.not_found", "That digest does not exist or is not yours.");
  const item = d.items[input.index];
  if (!item) raise(ctx, "validation.not_found", "That digest has no item there.");
  if (!item.undo) raise(ctx, "validation.precondition_failed", "That item cannot be undone.");
  const runId = boundRun(item);
  if (runId === undefined) raise(ctx, "validation.precondition_failed", "That item cannot be undone from here.");
  if (!ctx.call) raise(ctx, "internal.unavailable", "Undo is not available just now.");
  // as the person: the run's own undo decides whether they may, and holds what needs holding
  const result = await ctx.call("runs.undo", { runId });
  return { undone: true, ...(result === undefined ? {} : { result }) };
}
