// What the box says before anything is sent: what is typed is published, so it says where it goes and who will see it.
import type { Post } from "./queries.ts";
import { nameOf, type View } from "./render.ts";
import { audience, isFresh, readersOf } from "./topics.ts";

/** Who reads a post. One in a topic is read by those the topic is for. */
const readBy = (p: Post | undefined): "me" | "everyone" | "project" | "people" | undefined => (p?.place === "topic" ? (p.topic?.for ?? "people") : p?.place);

export const hint = (v: View): string => {
  const at = v.who.scope;
  if (!v.at && isFresh(at) && v.side.fresh) return `Post to ${v.side.fresh.name}. ${readersOf(audience(v.side.fresh))}`;
  const topic = v.side.list.get(at);
  if (!v.at && topic?.topicId) return `Post to ${topic.name}. ${readersOf(topic.for)}`;
  if (!v.at) return at ? `Post to ${v.who.projects.get(at) ?? "this project"}` : "Post to everyone";
  const post = v.page?.post;
  if (!post) return "Reply";
  const by = readBy(post);
  const readers = by === "me" ? "Only you see it." : by === "everyone" ? "Everyone sees it." : by === "people" ? "Only the people in this topic see it." : `${v.who.projects.get(post.projectId ?? "") ?? "This project"} sees it.`;
  return `Reply to ${nameOf(v.who, post.by.id)}. ${readers}`;
};

/** Who will be able to open a file sent from this page. */
export const openers = (v: View): string => {
  const post = v.page?.post;
  const here = v.side.list.get(v.who.scope);
  const fresh = isFresh(v.who.scope) ? v.side.fresh : null;
  const topic = fresh ? { for: audience(fresh) } : here?.topicId ? here : undefined;
  const place = v.at ? readBy(post) : topic ? topic.for : v.who.scope ? "project" : "everyone";
  if (place === "me") return "Only you can open this.";
  if (place === "everyone") return "Everyone who works here can open this. Guests cannot.";
  if (place === "people") return "Only the people in this topic can open this.";
  return `Everyone who can see ${v.who.projects.get((v.at ? post?.projectId : v.who.scope) ?? "") ?? "this project"} can open this.`;
};

/** Said after a send when someone named after @ was left out. The words themselves are saved. */
export const missedOut = (v: View, ids: string[]): string => `Saved. Not told, because this is not open to them: ${ids.map((id) => nameOf(v.who, id)).join(", ")}.`;
