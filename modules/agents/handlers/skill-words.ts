// A skill is words that are followed later, so one saved from outside words stays labelled (kernel law 6). The server keeps the labels by row id; this asks about them.
import type { AgentsCtx } from "../projections.ts";

/** Which of these skills (by row id, or the SKILL.md file of one in an agent's folder) hold words that came from outside the Space. */
export async function outsideSkills(ctx: AgentsCtx, ids: ReadonlyArray<string | undefined>, toLeaveOut = false): Promise<ReadonlySet<string>> {
  const asked = [...new Set(ids.filter((i): i is string => !!i))];
  if (asked.length === 0) return new Set();
  return new Set(((await ctx.call("gate.text.outside", { ids: asked, ...(toLeaveOut ? { toLeaveOut } : {}) })) as { outside: string[] }).outside);
}
