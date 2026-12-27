// Who a post tells: the people and agents it names, and the agent whose post it answers. Decided as the writer when the post is saved, and kept with it, so a restart loses nobody.
// Naming somebody never shows them more: a person is told only of a post they may read, an agent only in a project it may open for the writer's person, and only when that person may give it work.
import type { ForumCtx, PostRow, Where } from "../projections.ts";
import { gone, raise } from "../projections.ts";
import { mayOpen, peopleIn, topicRow } from "../topics.ts";
import type { TopicRow } from "../topics.ts";

export interface Mention {
  kind: "person" | "agent";
  id: string;
}
/** `answered`: told because the post answers it, not because it is named. */
interface Told extends Mention {
  answered?: true;
}
const VIEW = { perm: null, level: "view" } as const;

/** Where a post is. `people` is who is in a topic for some people. */
export type At = Where & { topic?: TopicRow; people?: string[] };

export function atOf(ctx: ForumCtx, r: PostRow): At {
  const topic = r.topic_id ? topicRow(ctx, r.topic_id) : undefined;
  return { place: r.place, projectId: r.project_id, ...(topic ? { topic, people: peopleIn(ctx, topic.id) } : {}) };
}

/** May this person read a post in this place? */
function reads(ctx: ForumCtx, person: string, at: At, of: string): boolean {
  const may = (type: string, id: string): boolean => ctx.mayAll?.([person], VIEW, { type, id }) === true;
  if (at.topic) return may("space", ctx.space) && mayOpen(at.topic, true, person, at.people ?? []);
  if (at.place === "me") return person === of;
  return may("space", ctx.space) && (at.place === "everyone" || (at.projectId !== null && may("project", at.projectId)));
}

/** May this agent be started on a post here, for this person? */
async function wakes(ctx: ForumCtx, agentId: string, at: Where, person: string): Promise<boolean> {
  if (at.place !== "project" || at.projectId === null) return false;
  if (ctx.agentMay?.(agentId, person, VIEW, { type: "project", id: at.projectId }) !== true) return false;
  try {
    return ((await ctx.call("agents.outside.usable", { agentId })) as { usable?: boolean }).usable === true;
  } catch {
    ctx.log?.warn("forum: an agent could not be checked, it is not told");
    return false;
  }
}

/** Who a new post tells, and which of the named it cannot tell. The answer for somebody who does not exist is the same as for somebody who may not read it. */
export async function whoIsTold(ctx: ForumCtx, at: At, person: string, under: PostRow | null, named: readonly Mention[]) {
  const told: Told[] = [];
  const notTold: Mention[] = [];
  const add = (t: Told): void => {
    if (t.id !== ctx.principal.id && !told.some((x) => x.id === t.id)) told.push(t);
  };
  for (const id of new Set(named.map((m) => m.id))) {
    if (id === ctx.principal.id) continue;
    const m: Mention = { kind: id.startsWith("agt_") ? "agent" : "person", id };
    if (named.some((x) => x.id === id && x.kind !== m.kind)) raise(ctx, "validation.bad_input", "A person or an agent was named as the other.");
    if (m.kind === "person" ? reads(ctx, id, at, person) : await wakes(ctx, id, at, person)) add(m);
    else notTold.push(m);
  }
  if (under?.author_kind === "agent" && under.author_id !== ctx.principal.id) {
    if (await wakes(ctx, under.author_id, at, person)) add({ kind: "agent", id: under.author_id, answered: true });
    // the writer may not start it: the person it wrote for hears of the answer
    else if (under.person !== person && reads(ctx, under.person, at, person)) add({ kind: "person", id: under.person, answered: true });
  }
  return { told, notTold };
}

const toldOf = (r: PostRow): Told[] => (r.told ? (JSON.parse(r.told) as Told[]) : []);

/** The named ones that were told, for whoever reads the post. */
export const mentionsOf = (r: PostRow): Mention[] => toldOf(r).filter((t) => !t.answered).map(({ kind, id }) => ({ kind, id }));

/** For the server alone (daemon/consumers.ts MODULE_PATH_CALL): who is still to be told of a saved post. Asked again now, because access may have changed since; whether the person may give an agent work is asked again by the engine. */
export function told(ctx: ForumCtx, input: { postId: string }) {
  const r = ctx.db.all("SELECT * FROM forum_post WHERE id = ?", input.postId)[0] as PostRow | undefined;
  if (!r || gone(ctx).includes(r.id)) return null;
  const all = toldOf(r);
  const at = atOf(ctx, r);
  return {
    by: { kind: r.author_kind, id: r.author_id },
    person: r.person,
    rootId: r.root_id,
    ...(r.parent_id ? { parentId: r.parent_id } : {}),
    ...(r.project_id ? { projectId: r.project_id } : {}),
    ...(r.thread_id ? { threadId: r.thread_id } : {}),
    people: all.filter((t) => t.kind === "person" && reads(ctx, t.id, at, r.person)).map((t) => ({ id: t.id, ...(t.answered ? { answered: true } : {}) })),
    agents: all.filter((t) => t.kind === "agent" && ctx.agentMay?.(t.id, r.person, VIEW, { type: "project", id: r.project_id }) === true).map((t) => t.id),
  };
}
