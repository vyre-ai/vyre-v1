// What this screen has been shown before, so that coming back never swaps an empty page for a full one: the last answer is drawn at once and the new one takes its place quietly.
// It is kept per data source, so nothing of one Space or person is ever drawn for another.
import type { Branch, Feed, Named, Post, PostPage } from "./queries.ts";

export interface Known {
  /** by project id, "" for everything */
  feeds: Map<string, Feed>;
  pages: Map<string, PostPage>;
  names: Map<string, Named>;
  projects: Map<string, string>;
  me: string;
}

const all = new WeakMap<object, Known>();

export function knownFor(data: object): Known {
  let k = all.get(data);
  if (!k) all.set(data, (k = { feeds: new Map(), pages: new Map(), names: new Map(), projects: new Map(), me: "" }));
  return k;
}

const inPage = (p: PostPage): Post[] => [...p.above, p.post, ...p.replies.flatMap((b: Branch) => [b, ...b.then])];

/** A post's page from what is already on screen, to show while the real one is read: the post itself, and how many answers it had. */
export function preview(
  id: string,
  posts: Feed["posts"] | null,
  page: PostPage | null,
): { page: PostPage; answers: number } | null {
  for (const p of posts ?? []) {
    if (p.postId === id) return { page: { post: p, above: [], replies: [] }, answers: p.replies };
    const under = p.latest.find((x) => x.postId === id);
    if (under) return { page: { post: under, above: [], replies: [] }, answers: 0 };
  }
  const found = page ? inPage(page).find((x) => x.postId === id) : undefined;
  return found
    ? { page: { post: found, above: [], replies: [] }, answers: (found as Partial<Branch>).replies ?? 0 }
    : null;
}
