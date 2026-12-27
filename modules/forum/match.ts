// The few posts that share words with a message, for an agent about to answer (design parts 6 and 27). Picked here, inside the Forum, so the answer holds only what is really given:
// whatever reads an answer to see which words came from outside then marks the chat for those posts and no others.
import { gone } from "./projections.ts";
import type { ForumCtx, PostRow } from "./projections.ts";

const PICKED = 3;
/** Words of a message that are looked for. */
const ASKED = 64;
const COMMON = new Set(
  "about after again also been before being could does done from have here into just like make more need only other over please should some than that their them then there these they thing this today want were what when where which will with work would your".split(" "),
);

// marks belong to the letter before them: without them a Thai word falls apart
export const words = (s: string): Set<string> =>
  new Set((s.toLowerCase().match(/[\p{L}\p{M}\p{N}]{4,}/gu) ?? []).filter((w) => !COMMON.has(w)));

/** Every thread is looked through by its words. A thread needs two shared words in all; from each of the best ones comes the one post that shares the most, the later one on a tie.
 * `open` is the query's own rule for which first posts the caller may see, with its values. */
export function matching(ctx: ForumCtx, open: { where: string; args: readonly unknown[] }, text: string, given: readonly string[]): PostRow[] {
  const asked = [...words(text)].slice(0, ASKED);
  if (asked.length < 2) return [];
  return ctx.db.all(
    `WITH hit AS MATERIALIZED (
       SELECT f.root_id, f.post_id, q.value AS word FROM json_each(?) q CROSS JOIN forum_words f ON f.body MATCH '"' || q.value || '"'
       WHERE f.post_id NOT IN (SELECT value FROM json_each(?))
     ),
     open AS (SELECT id, active_at FROM forum_post WHERE ${open.where}),
     thread AS (
       SELECT o.id, o.active_at, COUNT(DISTINCT h.word) AS shared FROM hit h JOIN open o ON o.id = h.root_id GROUP BY o.id HAVING shared >= 2
     ),
     best AS (
       SELECT t.id AS root, p.id, t.shared, t.active_at,
         ROW_NUMBER() OVER (PARTITION BY t.id ORDER BY COUNT(*) DESC, p.created_at DESC, p.id DESC) AS place
       FROM thread t JOIN hit h ON h.root_id = t.id JOIN forum_post p ON p.id = h.post_id
       WHERE p.id NOT IN (SELECT value FROM json_each(?))
       GROUP BY p.id
     )
     SELECT p.* FROM best b JOIN forum_post p ON p.id = b.id WHERE b.place = 1 ORDER BY b.shared DESC, b.active_at DESC, b.root DESC LIMIT ?`,
    JSON.stringify(asked),
    JSON.stringify(gone(ctx)),
    ...open.args,
    JSON.stringify(given),
    PICKED,
  ) as PostRow[];
}
