// Topics: who may see one, and which one a name means. A topic is for everyone who works here, for some people, or for one person, and that never changes: what was said to a few stays with them.
// Agents and apps from outside read only the topics for everyone, in any chat (reach gives them no person of their own). They may post only into a topic of their person's own.
import { fail } from "../../host/src/routes/errors.ts";
import { mintId } from "../../lib/ids.ts";
import { redact } from "../../lib/secret-scrub.ts";
import { agentBound } from "../../lib/redact.ts";
import { personOf, raise } from "./projections.ts";
import type { ForumCtx, Reach } from "./projections.ts";

export type Audience = "everyone" | "people" | "me";
export interface TopicRow {
  id: string;
  name: string;
  name_key: string;
  audience: Audience;
  person: string;
}
export interface Named {
  topicId?: string;
  topic?: string;
  topicFor?: Audience;
  topicPeople?: string[];
}
/** The same words for a topic that is closed to the caller and for one that was never there. */
export const NO_TOPIC = "There is no such topic.";

export const topicRow = (ctx: ForumCtx, id: string): TopicRow | undefined =>
  ctx.db.all("SELECT * FROM forum_topic WHERE id = ?", id)[0] as TopicRow | undefined;

export const peopleIn = (ctx: ForumCtx, id: string): string[] =>
  (ctx.db.all("SELECT person FROM forum_topic_person WHERE topic_id = ? ORDER BY person", id) as { person: string }[]).map((r) => r.person);

/** `people`: who is in a topic for some people. */
export function mayOpen(t: TopicRow, everyone: boolean, me: string | null, people: readonly string[]): boolean {
  if (t.audience === "everyone") return everyone;
  if (me === null) return false;
  return t.audience === "me" ? t.person === me : people.includes(me);
}

export interface Chosen {
  topic: TopicRow;
  /** Who is in it, when it is for some people. */
  people: string[];
  /** Set when the name is new: saves the topic and gives its id, or the id of the one a post at the same moment just made. Called once nothing else can refuse the post. */
  make?: () => string;
}

/** The topic a post goes into: by its id, or by its name, made if the caller sees none so called. */
export function choose(ctx: ForumCtx, may: Reach, input: Named): Chosen {
  const person = personOf(ctx);
  const bound = agentBound(ctx);
  // to write, an agent also finds its person's own topics: the words go only to that person
  const open = (t: TopicRow): boolean => may.topic(t.id) || (bound && t.audience === "me" && t.person === person);
  if (input.topicId !== undefined) {
    const t = topicRow(ctx, input.topicId);
    if (!t || !open(t)) raise(ctx, "validation.not_found", NO_TOPIC);
    return { topic: allowed(ctx, t), people: peopleIn(ctx, t.id) };
  }
  const name = redact((input.topic ?? "").normalize("NFC").replace(/[\p{Cc}\p{Cf}]/gu, "").replace(/\s+/g, " ").trim()).text;
  if (name === "") raise(ctx, "validation.bad_input", "Give the topic a name.");
  const key = name.toLowerCase();
  const others = [...new Set(input.topicPeople ?? [])];
  if (others.length && input.topicFor !== "people") raise(ctx, "validation.bad_input", "Only a topic for some people names them.");
  const wanted = others.length ? [...new Set([person, ...others])].sort().join() : null;
  const soNamed = (): TopicRow[] => (ctx.db.all("SELECT * FROM forum_topic WHERE name_key = ? ORDER BY created_at DESC, id DESC", key) as TopicRow[])
    .filter((t) => open(t) && (input.topicFor === undefined || t.audience === input.topicFor) && (wanted === null || peopleIn(ctx, t.id).sort().join() === wanted));
  const found = soNamed();
  // two of that name: a person says which, for the wrong one is read by the wrong people. An agent may write only in its person's own, and hears of no other.
  if (!bound && found.length > 1) which(ctx, found);
  const near = found.find((t) => t.audience === "me") ?? found[0];
  if (near) return { topic: allowed(ctx, near), people: peopleIn(ctx, near.id) };

  const audience: Audience = input.topicFor ?? (bound ? "me" : "everyone");
  const at = ctx.now();
  const topic = allowed(ctx, { id: mintId("top", at).replaceAll("-", ""), name, name_key: key, audience, person });
  const members = audience === "people" ? [...new Set([person, ...others])].sort() : [];
  if (members.some((p) => ctx.mayAll?.([p], { perm: null, level: "view" }, { type: "space", id: ctx.space }) !== true))
    raise(ctx, "validation.bad_input", "Only people who work here can be in a topic.");
  return {
    topic,
    people: members,
    make: () => {
      // only one with exactly the same readers: another of that name is somebody else's
      const since = soNamed().find((t) => t.audience === audience && peopleIn(ctx, t.id).sort().join() === members.join());
      if (since) return since.id;
      ctx.db.run(
        "INSERT INTO forum_topic (id, name, name_key, audience, person, by_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
        topic.id, name, key, audience, person, ctx.principal.id, at,
      );
      for (const p of members) ctx.db.run("INSERT INTO forum_topic_person (topic_id, person) VALUES (?, ?)", topic.id, p);
      return topic.id;
    },
  };
}

/** Refuses the post and gives the topics it could go into, each with who made it and who reads it. Only topics the caller sees are handed in. */
function which(ctx: ForumCtx, found: TopicRow[]): never {
  throw fail("validation.precondition_failed", ctx.trace.traceId, {
    message: `There are ${found.length} topics called "${found[0]?.name}". Choose the one you mean. Nothing was posted.`,
    details: {
      reason: "which_topic",
      topics: found.map((t) => ({ topicId: t.id, name: t.name, for: t.audience, person: t.person, ...(t.audience === "people" ? { people: peopleIn(ctx, t.id) } : {}) })),
    },
  });
}

/** An agent writes a topic only for its person, unless the door has checked this post. */
function allowed(ctx: ForumCtx, t: TopicRow): TopicRow {
  if (agentBound(ctx) && t.audience !== "me" && ctx.postsWide !== true)
    raise(ctx, "permission.no_grant", "More people would see this than saw what it came from. Post it in a topic only for your person, and they can post it wider.");
  return t;
}
