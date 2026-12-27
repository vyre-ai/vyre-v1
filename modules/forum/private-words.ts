// A post that more people read than saw the chat may not repeat, word for word, what the person typed in a private chat (owner, 26 Dec 2026). What they just asked for is left out (chat.messages.private_typed says which line that is).
import { raise } from "./projections.ts";
import type { ForumCtx } from "./projections.ts";

/** This many words in a row is a repeat; fewer happens by chance. */
export const REPEAT_WORDS = 8;

/** A topic's name, an answer to choose from and a remembered line are short, so fewer words make a repeat there. */
export const SHORT_WORDS = 5;

const wordsOf = (s: string): string[] => s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
const runs = (s: string, n: number): string[] => {
  const w = wordsOf(s);
  return w.slice(0, Math.max(0, w.length - n + 1)).map((_, i) => w.slice(i, i + n).join(" "));
};

/** Is some run of `n` words of the post also in one of these lines? */
export function repeats(post: string, lines: readonly string[], n: number = REPEAT_WORDS): boolean {
  const said = new Set(lines.flatMap((l) => runs(l, n)));
  return runs(post, n).some((r) => said.has(r));
}

interface Line {
  text: string;
  layer: string;
  status: string;
}

async function facts(ctx: ForumCtx, ask: Record<string, unknown>): Promise<Line[]> {
  const out: Line[] = [];
  let cursor: string | undefined;
  do {
    const page = (await ctx.call("memory.facts.list", { ...ask, status: ["current", "proposed"], limit: 500, ...(cursor === undefined ? {} : { cursor }) })) as { facts: Line[]; next?: string };
    out.push(...page.facts);
    cursor = page.next;
  } while (cursor !== undefined);
  return out;
}

/** What Vyre remembers about this person alone, and what was saved from their work into an agent's or a project's memory. Only what the whole company is already given is left out. */
async function remembered(ctx: ForumCtx): Promise<string[]> {
  const own = await facts(ctx, { layer: "person" });
  const saved = (await facts(ctx, { fromMe: true })).filter((f) => !(f.layer === "space" && f.status === "current"));
  return [...own, ...saved].map((f) => f.text);
}

/** What the person typed in any private chat, without what they just asked for. Nothing is traced: an agent can carry words from one chat into another by many routes. */
async function toldInPrivate(ctx: ForumCtx): Promise<string[]> {
  const { lines } = (await ctx.call("chat.messages.private_typed", ctx.thread === undefined ? {} : { threadId: ctx.thread })) as { lines: { text: string }[] };
  return lines.map((l) => l.text);
}

/** Every piece of a post that others will read: the words, then the short ones. */
export interface Written {
  long: readonly string[];
  short: readonly string[];
}

/** Refuses the post. A chat that can not be read counts as private with nothing to compare, so it refuses too. */
export async function keepPrivate(ctx: ForumCtx, person: string, post: Written): Promise<void> {
  const long = post.long.filter((x) => x !== "");
  const short = [...long, ...post.short.filter((x) => x !== "")];
  const found = (lines: readonly string[], n: number, of: readonly string[]): boolean => of.some((x) => repeats(x, lines, n));
  const refuse = (): never => raise(ctx, "validation.precondition_failed", "That repeats what your person told you in private, so it was not posted. Write what others need in your own words, or leave it out. Tell your person why, and that they can post it themselves.");

  if (short.some((x) => wordsOf(x).length >= SHORT_WORDS)) {
    const facts = await remembered(ctx);
    if (found(facts, SHORT_WORDS, short)) refuse();
  }
  const earlier = await toldInPrivate(ctx);
  if (found(earlier, REPEAT_WORDS, long) || found(earlier, SHORT_WORDS, post.short)) refuse();
}
