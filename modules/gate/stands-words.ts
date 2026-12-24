// Opening a place opens the tasks in it. When an agent asks its person for that, the card names every task whose words came from something the receiver may not open, and the mark covers them:
// a task put there while the question waits makes the yes stale, so nobody says yes to words they never heard of. A question that runs as the agent is refused at the door instead (host/src/invoke.ts).
import { visibleText } from "../../lib/visible-text.ts";
import type { GateCtx } from "./projections.ts";

/** Null: it could not be told, so nothing may go out on it. */
export async function wordsGoing(ctx: GateCtx, capName: string, input: unknown, who: { principal: { kind: string; id: string } } | undefined): Promise<{ line: string; facts: unknown } | null> {
  if (who?.principal.kind !== "person" || !ctx.wordsAlong) return { line: "", facts: null };
  try {
    const along = await ctx.wordsAlong(who.principal.id, capName, input);
    if (along.length === 0) return { line: "", facts: null };
    const named = along.flatMap((t) => (t.title === null ? [] : [visibleText(t.title, 80)]));
    const hidden = along.length - named.length;
    // every one of them: a list cut short would hide the one that matters
    const all = [...named, ...(hidden > 0 ? [`${hidden} you can not open`] : [])].join(", ");
    return { line: `Tasks with private words (${along.length}): ${all}`, facts: along };
  } catch {
    return null;
  }
}
