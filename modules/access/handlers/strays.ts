// Once, at the start: what was moved out of a project or a deal before that was refused. It is tied back to its record where that opens it to nobody; anything less clear is left for a person to look at.
import { storeOf } from "../projections.ts";
import type { AccessCtx } from "../projections.ts";
import { isClosed } from "./closed-shelves.ts";
import { judged, levels } from "./fresh-start.ts";
import { atLeast, audienceSet, clearShelves, settleForWriter } from "./share.ts";
import type { ShareCtx } from "./share.ts";

export type Pair = { folderId: string; recordId: string };

/** Takes what belongs to closed records off shared shelves, and answers which of these folders no longer hang under their record. One whose audience a person chose is as they want it. */
export async function strays(ctx: ShareCtx, i: { pairs: Pair[] }): Promise<{ strays: Pair[] }> {
  await clearShelves(ctx);
  const store = storeOf(ctx as unknown as AccessCtx);
  return {
    strays: i.pairs.filter(({ folderId, recordId }) => {
      const folder = store.resources.get(folderId);
      return folder !== undefined && store.resources.has(recordId) && folder.parentId !== recordId && folder.row?.["audienceChosen"] !== true;
    }),
  };
}

/**
 * Ties one folder back to its record when that opens it to nobody. For an open record nobody may gain or lose anything. For a closed one it may shut people out, and then whoever could open the folder
 * already may do more in it (its members, the Space's admins): leaving it would keep it open to everybody else. Answers whether it did.
 */
export async function tieBack(ctx: ShareCtx, i: Pair): Promise<{ tied: boolean }> {
  await settleForWriter(ctx as unknown as AccessCtx);
  const store = storeOf(ctx as unknown as AccessCtx);
  const folder = store.resources.get(i.folderId);
  if (folder?.type !== "folder" || store.resources.get(i.recordId)?.type !== "record") return { tied: false };
  const now = ctx.now();
  const things = judged(store, folder);
  // as the server decides: with the store's own snapshot an admin, whom only the role lets in, would seem to be shut out where the folder lies, and to gain by closing it
  const whoMay = (): Map<string, string | null> => levels(store, things, now, true);
  const before = whoMay();
  const marks = (): number[] => {
    const snap = store.snapshot();
    return things.map((r) => snap.effectiveLabel(r.id));
  };
  const marked = marks();
  let after: Map<string, string | null>;
  let unmarked: boolean;
  try {
    store.resources.set(folder.id, { ...folder, parentId: i.recordId });
    store.invalidate();
    after = whoMay();
    // a Restricted or Confidential place marks what lies in it: that is not lost either
    unmarked = marks().some((label, i) => label < marked[i]!);
  } finally {
    store.resources.set(folder.id, folder);
    store.invalidate();
  }
  const closed = isClosed(store, i.recordId);
  const changes = [...after].filter(([k, level]) => level !== before.get(k));
  const shutsOut = closed && changes.some(([, level]) => level === null);
  const gains = changes.some(([k, level]) => {
    const had = before.get(k) ?? null;
    return level !== null && (had === null || (!shutsOut && !atLeast("folder", had as never, level as never)));
  });
  if (gains || unmarked || (changes.length > 0 && !closed)) return { tied: false };
  await audienceSet(ctx, { resource: { type: "folder", id: folder.id }, follows: i.recordId });
  return { tied: true };
}
