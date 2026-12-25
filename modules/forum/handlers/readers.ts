// Who can read a post an agent is about to write, for the door: an agent that has read something closed needs no yes where nobody new reads its words (host/src/invoke.ts).
import { mayWriteTo, visible } from "../projections.ts";
import type { ForumCtx } from "../projections.ts";
import { aim, placed } from "./posts.ts";
import type { Aimed } from "./posts.ts";

type ReadersCtx = ForumCtx & { everyone?(): readonly string[] };
interface Asked {
  cap: string;
  /** Whom the agent works for: the door asks as this person, so the agent and its chat are named here. */
  person: string;
  agent: string;
  thread?: string;
  input: Partial<Aimed> & { postId?: string };
}

/** The people who can open the post this call writes; null while that is not known, and the door then counts the whole company. Guests are never among them: they have no Forum.
 * A post the call itself would refuse is refused here in the same words, so nobody is asked for a yes that can not work. */
export async function readers(ctx: ReadersCtx, i: Asked): Promise<string[] | null> {
  const as: ForumCtx = { ...ctx, principal: { kind: "agent", id: i.agent }, actingFor: i.person, ...(i.thread === undefined ? {} : { thread: i.thread }) };
  const place = i.cap === "forum.post" ? placed(as, i.input) : undefined;
  const to = place === undefined ? await visible(as, i.input.postId ?? "").then((p) => ({ place: p.place, projectId: p.project_id })) : await aim(as, { ...i.input, place });
  await mayWriteTo(as, to);
  // no agent can read such a post back (projections.ts reach), so its words stop here
  if (to.place === "me") return [i.person];
  const all = ctx.everyone?.() ?? [];
  if (all.length === 0 || !ctx.mayAll || to.projectId === null) return null;
  const opens = (p: string, type: string, id: string): boolean => ctx.mayAll!([p], { perm: null, level: "view" }, { type, id }) === true;
  return all.filter((p) => opens(p, "space", ctx.space) && opens(p, "project", to.projectId!));
}
