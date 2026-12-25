// A question with choices: what is offered is saved with the post, each reader picks one, and may change it or take it back.
import { redact } from "../../../lib/secret-scrub.ts";
import { agentBound } from "../../../lib/redact.ts";
import { personOf, raise, visible } from "../projections.ts";
import type { ForumCtx, PostRow } from "../projections.ts";
import { announce } from "./announce.ts";
import { postOut } from "./read.ts";

/** The choices as they will be saved. Refused before anything is written when two of them read the same. */
export function cleanChoices(ctx: ForumCtx, choices: string[] | undefined): string[] | undefined {
  if (!choices) return undefined;
  const clean = choices.map((c) => redact(c.trim()).text);
  if (clean.some((c) => c === "") || new Set(clean).size !== clean.length) raise(ctx, "validation.bad_input", "Each choice says something different.");
  return clean;
}

export function keepChoices(ctx: ForumCtx, postId: string, choices: string[] | undefined): void {
  if (choices) ctx.db.run("UPDATE forum_post SET choices = ? WHERE id = ?", JSON.stringify(choices), postId);
}

/** What was offered and who picked what, or nothing for a post that asks no such question. */
export function choicesOut(ctx: ForumCtx, postId: string) {
  const row = ctx.db.all("SELECT choices FROM forum_post WHERE id = ?", postId)[0] as { choices: string | null } | undefined;
  if (!row?.choices) return undefined;
  const picks = ctx.db.all("SELECT choice, by_id FROM forum_pick WHERE post_id = ? ORDER BY at, by_id", postId) as { choice: number; by_id: string }[];
  return (JSON.parse(row.choices) as string[]).map((text, i) => {
    const who = picks.filter((p) => p.choice === i).map((p) => p.by_id);
    return { text, count: who.length, mine: who.includes(ctx.principal.id), who };
  });
}

export async function choose(ctx: ForumCtx, input: { postId: string; choice: number; on?: boolean }) {
  const r: PostRow = await visible(ctx, input.postId);
  if (ctx.principal.kind === "agent" && r.author_kind === "agent" && r.author_id === ctx.principal.id) raise(ctx, "permission.no_grant", "This is your own question. Someone else picks the answer.");
  const offered = choicesOut(ctx, r.id);
  if (!offered?.[input.choice]) raise(ctx, "validation.bad_input", "That is not one of the choices.");
  if (input.on === false) ctx.db.run("DELETE FROM forum_pick WHERE post_id = ? AND by_id = ? AND choice = ?", r.id, ctx.principal.id, input.choice);
  else
    ctx.db.run(
      "INSERT OR REPLACE INTO forum_pick (post_id, person, by_id, choice, at) VALUES (?, ?, ?, ?, ?)",
      r.id,
      personOf(ctx),
      ctx.principal.id,
      input.choice,
      ctx.now(),
    );
  announce(ctx, r, "forum.reacted");
  return agentBound(ctx) ? {} : { post: postOut(ctx, r) };
}
