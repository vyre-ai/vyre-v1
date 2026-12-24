// What the box says before anything is sent: what is typed is published, so it says where it goes and who will see it.
import { nameOf, type View } from "./render.ts";

export const hint = (v: View): string => {
  if (!v.at) return v.who.scope ? `Post to ${v.who.projects.get(v.who.scope) ?? "this project"}` : "Post to everyone";
  const post = v.page?.post;
  if (!post) return "Reply";
  const readers = post.place === "me" ? "Only you see it." : post.place === "everyone" ? "Everyone sees it." : `${v.who.projects.get(post.projectId ?? "") ?? "This project"} sees it.`;
  return `Reply to ${nameOf(v.who, post.by.id)}. ${readers}`;
};

/** Who will be able to open a file sent from this page. */
export const openers = (v: View): string => {
  const post = v.page?.post;
  const place = v.at ? post?.place : v.who.scope ? "project" : "everyone";
  if (place === "me") return "Only you can open this.";
  if (place === "everyone") return "Everyone who works here can open this. Guests cannot.";
  return `Everyone who can see ${v.who.projects.get((v.at ? post?.projectId : v.who.scope) ?? "") ?? "this project"} can open this.`;
};
