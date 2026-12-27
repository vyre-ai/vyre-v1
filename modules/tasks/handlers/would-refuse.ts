// Before a person is asked for a yes to a change on a task: would the action itself refuse it afterwards, for what else its agent read? Then the question leads nowhere, and the door says no at once (daemon.ts, carriedWordsShut).
// It runs the checks of the action itself, as its agent, and changes nothing.
import type { Assignee, TasksCtx } from "../projections.ts";
import { findTask } from "../projections.ts";
import { byId } from "./person-named.ts";
import { ASK_THEMSELVES, NO_WORDS, chatToStayIn, refuseChange, refuseClosedTask, refuseHandover } from "./read-words.ts";

type Row = Record<string, unknown>;
type Slots = { assigned?: Assignee; reviewer?: Assignee; approver?: Assignee };
export interface Wanted {
  cap: string;
  input: Row;
  /** where what the agent has read is kept */
  place: string;
  /** the chat it works in */
  thread?: string;
  agent: string;
  asker: string;
}

/** A name alone, as an action takes it, is a person. */
const slot = (v: unknown): Assignee | undefined => (typeof v === "string" ? { kind: "person", id: v } : ((v ?? undefined) as Assignee | undefined));
const slotsOf = (r: Row): Slots => {
  const [assigned, reviewer, approver] = [slot(r["assigned"]), slot(r["reviewer"]), slot(r["approver"])];
  return { ...(assigned ? { assigned } : {}), ...(reviewer ? { reviewer } : {}), ...(approver ? { approver } : {}) };
};
const reasonOf = (e: unknown): unknown => {
  const x = e as { details?: { reason?: unknown }; error?: { details?: { reason?: unknown } } } | null;
  return x?.details?.reason ?? x?.error?.details?.reason;
};

async function check(ctx: TasksCtx, { cap, input }: Wanted): Promise<void> {
  if (ASK_THEMSELVES.has(cap)) {
    const top = cap === "tasks.plan" ? ((input["parent"] ?? {}) as Row) : input;
    const all = [top, ...(cap === "tasks.plan" ? ((input["children"] ?? []) as Row[]) : [])];
    const slots: (Assignee | undefined)[] = [];
    for (const r of all) {
      const s = await byId(ctx, slotsOf(r));
      slots.push(s.assigned, s.reviewer, s.approver);
    }
    const parentId = input["parentTaskId"];
    const recordId = top["recordId"] ?? (typeof parentId === "string" ? findTask(ctx.db, parentId)?.recordId : undefined);
    const place = cap === "tasks.plan" ? { recordId, parentTaskId: parentId } : input;
    await refuseClosedTask(ctx, slots, place);
    await chatToStayIn(ctx, place);
    return;
  }
  const t = typeof input["taskId"] === "string" ? findTask(ctx.db, input["taskId"]) : undefined;
  await refuseChange(ctx, cap, t, input);
  if (t === undefined) return;
  const { to } = await byId(ctx, { to: slot(input["to"]) });
  const { follower } = input;
  await refuseHandover(ctx, t, to);
  if (typeof follower === "string" && follower.startsWith("usr_")) await refuseHandover(ctx, t, { kind: "person", id: follower });
}

export async function wouldRefuse(ctx: TasksCtx, i: Wanted): Promise<boolean> {
  if (NO_WORDS.has(i.cap)) return false;
  const asAgent = Object.create(ctx, {
    principal: { value: { kind: "agent", id: i.agent } },
    actingFor: { value: i.asker },
    readIn: { value: i.place },
    thread: { value: i.thread },
  }) as TasksCtx;
  try {
    await check(asAgent, i);
    return false;
  } catch (e) {
    if (reasonOf(e) === "not_open_to_everyone") return true;
    // anything else that is wrong with the call is for the action to say
    if (reasonOf(e) === "person_unclear") return false;
    throw e;
  }
}
