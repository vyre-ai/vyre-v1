// Who can read a post, for the door: an agent that has read something closed needs no yes where nobody new reads its words (host/src/invoke.ts).
import type { ForumCtx, Place, PostRow } from "../projections.ts";

type ReadersCtx = ForumCtx & { everyone?(): readonly string[] };

/** The people who can open the post this call writes; null while that is not known, and the door then counts the whole company. Guests are never among them: they have no Forum. */
export function readers(ctx: ReadersCtx, i: { cap: string; person: string; input: { place?: Place; projectId?: string; postId?: string } }): string[] | null {
  let at: { place: Place; projectId: string | null; person: string };
  if (i.cap === "forum.post") {
    if (i.input.place === undefined) return null;
    at = { place: i.input.place, projectId: i.input.projectId ?? null, person: i.person };
  } else {
    const r = ctx.db.all("SELECT place, project_id, person FROM forum_post WHERE id = ?", i.input.postId ?? "")[0] as Pick<PostRow, "place" | "project_id" | "person"> | undefined;
    if (r === undefined) return null;
    at = { place: r.place, projectId: r.project_id, person: r.person };
  }
  // no agent can read such a post back (projections.ts reach), so its words stop here
  if (at.place === "me") return [at.person];
  const all = ctx.everyone?.() ?? [];
  if (all.length === 0 || !ctx.mayAll) return null;
  const opens = (p: string, type: string, id: string): boolean => ctx.mayAll!([p], { perm: null, level: "view" }, { type, id }) === true;
  const staff = all.filter((p) => opens(p, "space", ctx.space));
  if (at.place === "everyone") return staff;
  return at.projectId === null ? null : staff.filter((p) => opens(p, "project", at.projectId!));
}
