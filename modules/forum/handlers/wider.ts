// What an agent's post needs before others may read it: the door asks this first, and a post that only its person reads, or that stays in the project of its chat, needs nothing (host/src/invoke.ts).
import { redact } from "../../../lib/secret-scrub.ts";
import { mayWriteTo, personOf, raise } from "../projections.ts";
import type { ForumCtx } from "../projections.ts";
import { peopleIn } from "../topics.ts";
import { aim, placed, words } from "./posts.ts";
import type { Aimed, Words } from "./posts.ts";
import { cleanChoices } from "./choices.ts";

type WiderCtx = ForumCtx & { everyone?(): readonly string[] };
type PostInput = Partial<Aimed> & Words & { skill?: string; jobs?: unknown[] };
export interface Wider {
  /** The post exactly as it will be written: keys taken out, and a topic that is there named by its id. */
  input: Record<string, unknown>;
  /** Who will read it; null is everyone who works here. */
  readers: string[] | null;
  topic?: { name: string; isNew: boolean };
  project?: string;
}

/** Null when no yes is needed. Asked as the person, so what they may not write themselves is refused here, before a card is made. */
export async function wider(ctx: WiderCtx, i: { person: string; agent: string; thread?: string; input: PostInput }): Promise<Wider | null> {
  const as: ForumCtx = { ...ctx, principal: { kind: "agent", id: i.agent }, actingFor: i.person, ...(i.thread === undefined ? {} : { thread: i.thread }) };
  const input = { ...i.input, place: placed(as, i.input) };
  if (input.place === "me" || input.topicFor === "me") return null;
  personOf(ctx);
  const to = await aimed(ctx, input);
  if (to === null) return null;
  if (to.place === "project" && (await mayWriteTo(as, to).then(() => true, () => false))) return null;
  // a new name with nobody named is a topic only for the person, as it is for every agent
  if (to.topic && (to.topic.audience === "me" || (to.make && input.topicFor === undefined))) return null;
  if (input.files?.length) raise(ctx, "validation.bad_input", "Only a person adds files to a post. Post it without them.");
  if (input.skill !== undefined || input.jobs?.length) raise(ctx, "permission.no_grant", "A skill is shared only in the project of its chat. Post it without the skill.");

  const { body, more } = words(ctx, input);
  const choices = cleanChoices(ctx, input.choices);
  const { topicId: _id, topic: _name, topicFor: _for, topicPeople: _people, ...rest } = input;
  const members = !to.topic || to.topic.audience !== "people" ? null : to.make ? [...new Set([i.person, ...(input.topicPeople ?? [])])].sort() : peopleIn(ctx, to.topic.id);
  const where = !to.topic
    ? {}
    : to.make
      ? { topic: to.topic.name, topicFor: to.topic.audience, ...(members ? { topicPeople: members } : {}) }
      : { topicId: to.topic.id };
  return {
    input: { ...rest, ...where, body, ...(more === null ? {} : { more }), ...(choices ? { choices } : {}) },
    readers: to.projectId === null ? members : inProject(ctx, to.projectId),
    ...(to.topic ? { topic: { name: to.topic.name, isNew: to.make !== undefined } } : {}),
    ...(to.projectId === null ? {} : { project: await titleOf(ctx, to.projectId) }),
  };
}

/** Where the person's own post of this would go; null when the name is that of a topic only they read. Two shared topics of one name are not listed to an agent. */
async function aimed(ctx: ForumCtx, input: Aimed): Promise<Awaited<ReturnType<typeof aim>> | null> {
  try {
    return await aim(ctx, input);
  } catch (e) {
    const d = (e as { error?: { details?: { reason?: string; topics?: { for: string }[] } } }).error?.details;
    if (d?.reason !== "which_topic") throw e;
    if (d.topics?.some((t) => t.for === "me")) return null;
    return raise(ctx, "validation.precondition_failed", "More than one topic has that name, so nobody was asked. Ask your person which one they mean, or use another name.");
  }
}

function inProject(ctx: WiderCtx, projectId: string): string[] {
  const opens = (p: string, type: string, id: string): boolean => ctx.mayAll?.([p], { perm: null, level: "view" }, { type, id }) === true;
  return (ctx.everyone?.() ?? []).filter((p) => opens(p, "space", ctx.space) && opens(p, "project", projectId));
}

async function titleOf(ctx: ForumCtx, projectId: string): Promise<string> {
  const { project } = (await ctx.call("projects.get", { projectId })) as { project: { title?: string } };
  return project.title ?? "";
}
