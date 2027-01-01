// Who will read a check-in on a goal with no project, for the door: an agent that has read something closed needs no yes where nobody new reads its words (host/src/invoke.ts).
import { everyoneIn } from "../../../lib/closed-words.ts";
import { ensure, getGoal } from "../projections.ts";
import type { GoalsCtx } from "../projections.ts";

type ReadersCtx = GoalsCtx & { readsChat?(people: readonly string[], chat: { type: string; id: string | null }): boolean };
interface Asked {
  input: { goalId?: string };
}

/** Its owner, the people who help on it, and whoever else can open its chat, where the check-in lands. Null for a goal of a project, or when any of that is not known: the door then counts the whole company. */
export async function readers(ctx: ReadersCtx, i: Asked): Promise<string[] | null> {
  ensure(ctx.db);
  const g = i.input.goalId === undefined ? undefined : getGoal(ctx.db, i.input.goalId);
  const all = everyoneIn(ctx);
  // an owner who has left: admins read the goal then, so nothing is narrowed
  if (!g || g.projectId || !g.threadId || all === null || !all.includes(g.owner) || !ctx.readsChat) return null;
  // who sits in the chat is the chat door's answer: the kernel's grant on a thread alone is every colleague's
  const chat = { type: "thread", id: g.threadId };
  return all.filter((p) => p === g.owner || g.helpers.some((h) => h.id === p) || ctx.readsChat!([p], chat) === true);
}
