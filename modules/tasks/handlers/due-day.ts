// The day a task is due, as a text names it ("2026-12-30", or with a time). An agent writes the day; the instant is worked out here, on the clock the agent is told to write times in
// (modules/engine/context.ts): the Space's in a chat others share, else that of the person who asks.
import { instantOf, localInput, validZone } from "../../../lib/zones.ts";
import { raise, tzOf } from "../projections.ts";
import type { TasksCtx } from "../projections.ts";

/** A day with no time ends when the working day does, as a day said in a meeting. */
const END_OF_DAY = "17:00";

type Dated = { due?: number; dueInMinutes?: number; dueDay?: string };

type Chat = { parentThreadId?: string; channelId?: string; recordId?: string; members?: readonly { kind?: string }[] };
const othersShare = (t: Chat | undefined): boolean =>
  t !== undefined && (t.channelId !== undefined || t.recordId !== undefined || (t.members ?? []).filter((m) => m.kind === "person").length > 1);

/** The zone of the clock a day named in this call is read on. */
async function zoneOf(ctx: TasksCtx): Promise<string> {
  const own = tzOf(ctx.db, ctx.actingFor ?? ctx.principal.id);
  const zone = ctx.principal.kind === "agent" && ctx.thread !== undefined ? ((await sharedZone(ctx, ctx.thread)) ?? own) : own;
  return validZone(zone) ? zone : "UTC";
}
async function sharedZone(ctx: TasksCtx, threadId: string): Promise<string | undefined> {
  const chat = async (id: string): Promise<Chat | undefined> => ((await ctx.call?.("threads.get", { threadId: id })) as { thread?: Chat } | undefined)?.thread;
  try {
    const here = await chat(threadId);
    if (!othersShare(here) && !(here?.parentThreadId !== undefined && othersShare(await chat(here.parentThreadId)))) return undefined;
    const zone = ((await ctx.call?.("spaces.get", {})) as { space?: { timezone?: string } } | undefined)?.space?.timezone;
    return validZone(zone) ? zone : undefined;
  } catch {
    return undefined; // the chat can not be read now: the person's own clock
  }
}

/** The same input with `due` worked out from the day or from the minutes. Refused when the day is no day, or when the call says the due time in two ways. */
export async function withDue<T extends Dated>(ctx: TasksCtx, input: T): Promise<T> {
  // "in 5 minutes" is summed here: a model's own clock is as old as its prompt, so its sum can name a time that has passed
  if (input.dueDay === undefined) return typeof input.dueInMinutes === "number" ? { ...input, due: ctx.now() + input.dueInMinutes * 60_000 } : input;
  const unclear = (message: string): never => raise(ctx, "validation.precondition_failed", message, { reason: "due_unclear" });
  if (input.due !== undefined || input.dueInMinutes !== undefined) return unclear("Say when it is due in one way only: the day, or the minutes from now.");
  const wall = input.dueDay.includes("T") ? input.dueDay : `${input.dueDay}T${END_OF_DAY}`;
  // read as UTC first, where no hour is ever skipped: what comes back different was no real day or time
  const real = instantOf(wall, "UTC");
  const at = real !== null && localInput(real, "UTC") === wall ? instantOf(wall, await zoneOf(ctx)) : null;
  return at === null ? unclear("That is not a day. Write it as 2026-12-30, or with a time as 2026-12-30T09:30.") : { ...input, due: at };
}
