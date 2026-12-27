// Before anybody is asked for a yes about a goal (impl.ts askChecks): a card comes only for what the yes can really do, and only when the owner's own word is behind the turn. A routine, a wake-up or an
// agent of somebody else hears the refusal at once. Passing here changes nothing: the call itself checks again.
import { ownerAnswered } from "../../../lib/owner-asked.ts";
import { ENDED, LIVE, isAdmin, isOwner, isSystem, raise, refuseNotOwner, visible } from "../projections.ts";
import type { Goal, GoalsCtx } from "../projections.ts";
import { checkAskedFields } from "./caps.ts";

type In = Record<string, unknown>;

const mayAlready = (ctx: GoalsCtx, g: Goal): boolean => isOwner(ctx, g) || isSystem(ctx) || isAdmin(ctx);

/** The most chats one above another that are looked at; a longer row counts as not known. */
const MOST_ABOVE = 20;
/** Whether this chat, or one it was opened from, read a stranger's words. What cannot be read counts as yes. */
async function readOutside(ctx: GoalsCtx): Promise<boolean> {
  if (!ctx.thread || !ctx.call) return true;
  try {
    const ids: string[] = [];
    for (let at: string | undefined = ctx.thread; at !== undefined && !ids.includes(at); ) {
      if (ids.length === MOST_ABOVE) return true;
      ids.push(at);
      const above = (await ctx.call("threads.get", { threadId: at })) as { thread: { parentThreadId?: string } };
      at = above.thread.parentThreadId;
    }
    const found = (await ctx.call("gate.text.outside", { ids })) as { outside?: unknown };
    return !Array.isArray(found.outside) || found.outside.length > 0;
  } catch {
    return true; // not known, so nobody is asked
  }
}

/** A goal's owner is asked about a change of it only in a turn they wrote or pressed something in. */
async function mustBeTheirWord(ctx: GoalsCtx, g: Goal): Promise<void> {
  if (!mayAlready(ctx, g) && !(await ownerAnswered(ctx, g.owner))) refuseNotOwner(ctx);
}
/** Starting a goal shows its owner everything it will do, so an agent may ask for that by itself too, but not after it read a stranger's words. */
async function mustBeTheirsToStart(ctx: GoalsCtx, g: Goal): Promise<void> {
  if (mayAlready(ctx, g) || (await ownerAnswered(ctx, g.owner))) return;
  if (await readOutside(ctx)) refuseNotOwner(ctx);
}

const refuse = (ctx: GoalsCtx, message: string, reason: string): never => raise(ctx, "validation.precondition_failed", message, { reason });

export const askChecks = {
  "goals.stop": async (ctx: GoalsCtx, input: In): Promise<void> => {
    const g = visible(ctx, String(input["goalId"]));
    await mustBeTheirWord(ctx, g);
    if (ENDED.has(g.status) && g.status !== "missed") refuse(ctx, `This goal is ${g.status} already.`, "ended");
  },
  "goals.pause": async (ctx: GoalsCtx, input: In): Promise<void> => {
    const g = visible(ctx, String(input["goalId"]));
    await mustBeTheirWord(ctx, g);
    if (!LIVE.has(g.status)) refuse(ctx, `A ${g.status} goal cannot be paused.`, "not_live");
  },
  "goals.extend": async (ctx: GoalsCtx, input: In): Promise<void> => {
    const g = visible(ctx, String(input["goalId"]));
    await mustBeTheirWord(ctx, g);
    if (Number(input["deadline"]) <= ctx.now()) refuse(ctx, "Pick a time that has not passed.", "deadline_past");
    if (g.status === "done" || g.status === "stopped" || g.status === "draft") refuse(ctx, `A ${g.status} goal cannot be extended.`, "not_extendable");
  },
  "goals.update": async (ctx: GoalsCtx, input: In): Promise<void> => {
    const g = visible(ctx, String(input["goalId"]));
    await mustBeTheirWord(ctx, g);
    if (!mayAlready(ctx, g)) await checkAskedFields(ctx, g, input);
  },
  "goals.confirm": async (ctx: GoalsCtx, input: In): Promise<void> => {
    const g = visible(ctx, String(input["goalId"]));
    await mustBeTheirsToStart(ctx, g);
    if (g.status !== "draft") refuse(ctx, `This goal is ${g.status} already.`, "not_draft");
  },
  "goals.resume": async (ctx: GoalsCtx, input: In): Promise<void> => {
    const g = visible(ctx, String(input["goalId"]));
    await mustBeTheirsToStart(ctx, g);
    if (g.status !== "paused") refuse(ctx, "Only a paused goal resumes.", "not_paused");
  },
};
