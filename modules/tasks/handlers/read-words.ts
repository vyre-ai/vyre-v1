// The words of a task reach everybody who can open it, and an agent may have written them from something one of them may not open (guard, ways out 1, 2 and 9). So every change an agent makes is asked
// about here first, in one place for all of them; only the actions named below, which carry no words, go through. What the words were made from is kept with the task: an agent in a new chat
// knows nothing of it, and could give the task to somebody else. A person who passes a task on themselves is never stopped: they know what they show.
import { hasReads, peekReads, readPlace } from "../../../host/src/seams/answer-reads.ts";
import { keptReads, perAsker } from "../../../host/src/seams/answer-kept.ts";
import type { TaskAlong, WordsVerdict } from "../../../host/src/gateway/task-shared.ts";
import { besidesItself, closedReads } from "../../../lib/answer-closed.ts";
import { anyClosed, closedDetails, everyoneIn, membersIn, notOpen, openersOf, readersAt } from "../../../lib/closed-words.ts";
import type { WordsLand } from "../../../lib/closed-words.ts";
import { pastOwnChat, pastOwnProject } from "../../../lib/own-project.ts";
import { findTask, personOn, raise, visibleTo } from "../projections.ts";
import type { Assignee, Db, Task, TasksCtx } from "../projections.ts";
import { titleFor } from "../request-words.ts";

type Row = Record<string, unknown>;
type Handler = (ctx: TasksCtx, input: never) => Promise<unknown>;
type Read = { type: string; id: string | null; person: string; others?: boolean; opened?: boolean };
type Place = { type: "record" | "task" | "run"; id: string };

/** Actions that put no words on a task and give it to nobody: reading, taking, putting away, taking something off it. A new action is asked about until it is named here. */
export const NO_WORDS: ReadonlySet<string> = new Set([
  "tasks.by_key", "tasks.changes", "tasks.clock", "tasks.count_needs_you", "tasks.digest", "tasks.get", "tasks.history", "tasks.index", "tasks.list", "tasks.my_work", "tasks.needs_you", "tasks.rev",
  "tasks.still_needed",
  "tasks.agent_on_it", "tasks.delete", "tasks.release", "tasks.restore", "tasks.snooze", "tasks.still_answer", "tasks.take", "tasks.unarchive",
  "tasks.dependencies.add", "tasks.dependencies.remove", "tasks.followers.remove", "tasks.links.remove", "tasks.working_notes.delete",
]);
/** They ask for themselves, because only they know who gets the new tasks. */
export const ASK_THEMSELVES: ReadonlySet<string> = new Set(["tasks.create", "tasks.plan"]);
/** What an input holds beside words: which task, which step, when. Anything else counts as words. */
const PLAIN: ReadonlySet<string> = new Set([
  "taskId", "idempotencyKey", "expectedVersion", "threadId", "workerThread", "slot", "follower", "recordId", "fileId", "parentTaskId", "verdict", "action", "due", "start", "effort", "priority",
]);
const wordy = (cap: string, input: Row): boolean =>
  Object.entries(input).some(([k, v]) => v !== undefined && !PLAIN.has(k) && !(k === "to" && cap !== "tasks.ask") && !(k === "expectedFrom" && cap === "tasks.transition"));

const text = (v: unknown): v is string => typeof v === "string" && v !== "";
/** Where the task goes with this call: who can open that place can open the task. */
function placesIn(input: Row): Place[] {
  const project = (input.fields as Row | undefined)?.["project"];
  return [
    ...[input.recordId, project].filter(text).map((id): Place => ({ type: "record", id })),
    ...(text(input.parentTaskId) ? [{ type: "task", id: input.parentTaskId } as const] : []),
  ];
}

/** `place`: where what this agent has read is kept, its chat or, for one from outside, its own place. */
type Asking = { asker: string; place: string };
function asking(ctx: TasksCtx): Asking | null {
  const place = readPlace(ctx);
  return ctx.principal.kind === "agent" && ctx.actingFor !== undefined && place !== undefined ? { asker: ctx.actingFor, place } : null;
}

/** What the agent has read in this chat. Not the task itself: whoever can open it has its words, and what those were made from is kept with it. */
function readNow(ctx: TasksCtx, taskId?: string): Read[] {
  const a = asking(ctx);
  if (a === null) return [];
  return peekReads(a.place, ctx.principal.id, a.asker)
    .filter((r) => !(r.type === "task" && r.id === taskId))
    .map((r) => ({ ...r, person: a.asker }));
}

/** What an agent had read for the step of an automation that makes this call, and nobody it was read for has said yes to. */
const readByStep = (ctx: TasksCtx): Read[] => (ctx.stepRead ?? []).flatMap(({ person, reads }) => reads.map((r) => ({ ...r, person })));

/** What the words on this task, and on those under it, were made from. */
function readFor(db: Db, taskId: string): Read[] {
  const rows = db.all(
    `WITH RECURSIVE under(id) AS (SELECT ? UNION SELECT m.id FROM tasks_meta m JOIN under u ON m.parent_task = u.id)
     SELECT DISTINCT r.resource_type AS type, r.resource_id AS id, r.person AS person FROM tasks_read r JOIN under u ON r.task_id = u.id`,
    taskId,
  ) as { type: string; id: string; person: string }[];
  return rows.map((r) => ({ type: r.type, id: r.id === "" ? null : r.id, person: r.person }));
}

/** Keep with the task what its words were made from. Returns how to take that back, for a change that did not happen. */
export function keepRead(ctx: TasksCtx, taskId: string): () => void {
  const a = asking(ctx);
  const chat = a === null ? [] : keptReads(a.place, ctx.principal.id);
  const added: [string, string, string][] = [];
  for (const r of [...chat, ...readByStep(ctx).map((x) => ({ ...x, askers: [x.person] }))]) {
    if (r.type === "task" && r.id === taskId) continue;
    for (const person of r.askers) {
      const row: [string, string, string] = [r.type, r.id ?? "", person];
      if (Number(ctx.db.run("INSERT OR IGNORE INTO tasks_read (task_id, resource_type, resource_id, person) VALUES (?, ?, ?, ?)", taskId, ...row).changes) > 0) added.push(row);
    }
  }
  return () => {
    for (const row of added) ctx.db.run("DELETE FROM tasks_read WHERE task_id = ? AND resource_type = ? AND resource_id = ? AND person = ?", taskId, ...row);
  };
}

const canOpen = (ctx: TasksCtx, person: string, at: Place): boolean => ctx.mayAll?.([person], { perm: null, level: "view" }, at) === true;
/** Everybody who can open one of these; null while that is not known. */
function whoOpens(ctx: TasksCtx, at: readonly Place[], t?: Task): string[] | null {
  if (at.length === 0) return [];
  const all = everyoneIn(ctx);
  if (all === null || !ctx.mayAll) return null;
  return all.filter((p) => (t !== undefined && personOn(t, p)) || at.some((x) => canOpen(ctx, p, x)));
}
/** The people a slot stands for; null when nobody can say. An agent asks for itself when it opens the task. */
function peopleOf(ctx: TasksCtx, to: Assignee): readonly string[] | null {
  if (to.kind === "person") return [to.id];
  if (to.kind === "agent") return [];
  if ((to.kind !== "group" && to.kind !== "role") || !ctx.inSeat) return null;
  const seat = { kind: to.kind, id: to.id };
  const inIt = everyoneIn(ctx)?.filter((p) => ctx.inSeat?.(seat, p) === true) ?? [];
  return inIt.length > 0 ? inIt : null; // nobody found is not the same as nobody there
}

async function closedTo(ctx: TasksCtx, reads: readonly Read[], people: readonly string[] | null): Promise<boolean> {
  for (const r of reads) if (await anyClosed(ctx, [r], people, r.person)) return true;
  return false;
}
/** May the person the agent works for open all of it? Then a yes from them can let the words out; nobody else's may. */
async function theirsToGive(ctx: TasksCtx, reads: readonly Read[], asker: string | undefined): Promise<boolean> {
  return asker !== undefined && !(await closedTo(ctx, reads, [asker]));
}
const refuse = async (ctx: TasksCtx, what: string, reads: readonly Read[]): Promise<never> =>
  raise(ctx, "validation.precondition_failed", notOpen(what), closedDetails(await theirsToGive(ctx, reads, ctx.actingFor)));

/** A new task: whom it is for, and who can open the place it is filed in. */
export async function refuseClosedTask(ctx: TasksCtx, slots: readonly (Assignee | undefined)[], input: Row = {}): Promise<void> {
  const a = asking(ctx);
  const reads = readNow(ctx);
  if (a === null || reads.length === 0) return;
  const people = slots.flatMap((s) => (s?.kind === "person" ? [s.id] : []));
  const unnamed = slots.some((s) => s !== undefined && s.kind !== "person" && s.kind !== "agent");
  if ((unnamed && hasReads(a.place, ctx.principal.id, a.asker)) || (await closedTo(ctx, reads, people)) || (await closedTo(ctx, reads, whoOpens(ctx, placesIn(input)))))
    await refuse(ctx, "this task is for, so it can not be made", reads);
}

/** A step of an automation makes a task as a person or as the company, with words an agent may have put in a formula that nobody could read. So it is held to what that agent had read, as a chat message of a step is. */
export async function refuseClosedStep(ctx: TasksCtx, slots: readonly (Assignee | undefined)[], input: Row = {}): Promise<void> {
  const reads = readByStep(ctx);
  if (reads.length === 0) return;
  const source = input.source as { kind?: unknown; id?: unknown } | undefined;
  const filed = placesIn(input);
  // filed nowhere, it stays with its run
  const at: Place[] = filed.length === 0 && source?.kind === "run" && text(source.id) ? [{ type: "run", id: source.id }] : filed;
  const opens = whoOpens(ctx, at);
  const people = [...slots.flatMap((s) => (s ? [peopleOf(ctx, s)] : [])), opens?.length ? opens : null]; // nobody found is not the same as nobody there
  for (const who of people)
    if (await closedTo(ctx, reads, who))
      raise(ctx, "validation.precondition_failed", "An agent wrote this task after reading something that not everyone who would get it may open, so it was not made.", { reason: "not_open_to_everyone" });
}

function chatDeps(ctx: TasksCtx): Parameters<typeof closedReads>[0] | null {
  const { call, mayAll } = ctx;
  if (!call || !mayAll) return null;
  return { call: call.bind(ctx), mayAll: mayAll.bind(ctx), readsChat: (who, chat) => ctx.readsChat?.(who, chat) === true, nothingMissing: (who, record, askers) => ctx.nothingMissing?.(who, record, askers) === true, everyone: () => ctx.everyone?.() ?? [] };
}
/** Which of these tasks may somebody who reads one of these chats not open? All of them when that is not known. */
export async function shutInChats(ctx: TasksCtx, taskIds: readonly string[], chats: readonly string[], asker: string): Promise<ReadonlySet<string>> {
  const d = chatDeps(ctx);
  const tasks = [...new Set(taskIds)].map((id) => ({ type: "task", id }));
  const shut = new Set<string>();
  for (const threadId of tasks.length === 0 ? [] : new Set(chats)) for (const r of d === null ? tasks : await closedReads(d, tasks, { threadId, asker })) shut.add(r.id);
  return shut;
}
/** Is one of these closed to somebody who reads this chat? Asked of the chat itself, the way an answer is: the kernel alone does not say whom a chat lets in. */
async function closedInChat(ctx: TasksCtx, reads: readonly Read[], threadId: string): Promise<boolean> {
  const d = chatDeps(ctx);
  if (d === null) return reads.length > 0;
  for (const r of reads) if ((await closedReads(d, [r], { threadId, asker: r.person })).length > 0) return true;
  return false;
}

/**
 * The chat a new task stays with, because the agent read something there that is not open to the whole company; null when it read nothing of the kind. Filed nowhere, the task would be open to everybody. It is the chat of the
 * running session, never one the agent names. Refused when somebody in that chat may not open what was read: they could open the task.
 */
export async function chatToStayIn(ctx: TasksCtx, input: Row = {}): Promise<string | null> {
  const a = asking(ctx);
  if (a === null) return null;
  const reads: Read[] = keptReads(a.place, ctx.principal.id).flatMap(perAsker);
  if (!(await closedTo(ctx, reads, membersIn(ctx)))) return null;
  const filed = placesIn(input).some((p) => p.type === "record");
  // no chat to stay with: filed in a place it is as open as that place (refuseClosedTask), filed nowhere it would be open to everybody
  if (ctx.thread === undefined) return filed ? null : refuse(ctx, "in the company, and they could open this task, so it can not be made", reads);
  if (!filed && (await closedInChat(ctx, reads, ctx.thread))) await refuse(ctx, "in this chat, and they could open this task, so it can not be made", reads);
  return ctx.thread;
}

/** An agent gives the task to somebody, or adds them to it: they read all of it, also what was written in another chat. */
export async function refuseHandover(ctx: TasksCtx, t: Task, to: Assignee | null | undefined): Promise<void> {
  if (ctx.principal.kind !== "agent" || !to) return;
  const reads = [...readFor(ctx.db, t.id), ...readNow(ctx, t.id)];
  if (reads.length > 0 && (await closedTo(ctx, reads, peopleOf(ctx, to)))) await refuse(ctx, "who would get this task, so it stays where it is", reads);
}

/** The same for sharing it, or the place it is in, asked by the door for the agent that shares. `to`: null when it is not known who gets it. `place`: where what the agent has read is kept, when it shares the task itself. `chat`: the words go to whoever reads this chat. `company`: to every member, and to the guests who may read where they `land`, or only to `readers` where the place knows them. `reads`: what the words were made from, when it was kept elsewhere. */
export async function wordsShut(
  ctx: TasksCtx,
  i: { taskIds: readonly string[]; to: readonly { kind: string; id: string }[] | null; place?: string; agent: string; asker?: string; chat?: string; company?: boolean; land?: WordsLand | null; readers?: readonly string[]; home?: string; under?: Record<string, readonly string[]>; seen?: readonly string[]; reads?: readonly { type: string; id: string | null }[] },
): Promise<WordsVerdict> {
  const now = i.place === undefined || i.asker === undefined ? [] : peekReads(i.place, i.agent, i.asker).filter((r) => !(r.type === "task" && r.id !== null && i.taskIds.includes(r.id)) && !i.seen?.includes(`${r.type}:${r.id ?? ""}`));
  const all = [...i.taskIds.flatMap((id) => readFor(ctx.db, id)), ...(i.asker === undefined ? [] : [...now, ...(i.reads ?? [])]).map((r) => ({ ...r, person: i.asker! }))];
  const reads: Read[] = [...new Map(all.map((r) => [JSON.stringify(r), r])).values()];
  if (reads.length === 0) return "open";
  if (i.chat !== undefined && (await closedInChat(ctx, besidesItself(reads, i.agent), i.chat))) return (await theirsToGive(ctx, reads, i.asker)) ? "ask" : "shut";
  if (i.company === true) {
    const readers = i.readers ?? (i.asker === undefined ? null : await openersOf(ctx, i.land ?? null, i.asker, i.agent)) ?? readersAt(ctx, i.land ?? null);
    return (await closedTo(ctx, pastOwnChat(ctx, i, readers, await pastOwnProject(ctx, i, besidesItself(reads, i.agent))), readers)) ? ((await theirsToGive(ctx, reads, i.asker)) ? "ask" : "shut") : "open";
  }
  const people = i.to === null ? [null] : i.to.map((to) => peopleOf(ctx, to as Assignee));
  const left = pastOwnChat(ctx, i, people.some((who) => who === null) ? null : people.flatMap((who) => who ?? []), reads);
  for (const who of people) if (await closedTo(ctx, left, who)) return (await theirsToGive(ctx, reads, i.asker)) ? "ask" : "shut";
  return "open";
}

/** Which of these tasks would show one of `to` words from something they may not open: the question names them (modules/gate/stands-words.ts). A title the one who is asked can not open is left out. */
export async function wordsAlong(ctx: TasksCtx, i: { taskIds: readonly string[]; to: readonly { kind: string; id: string }[] | null }): Promise<TaskAlong[]> {
  const people = i.to === null ? [null] : i.to.map((to) => peopleOf(ctx, to as Assignee));
  const along: TaskAlong[] = [];
  for (const id of i.taskIds) {
    const reads = readFor(ctx.db, id);
    let closed = false;
    for (const who of people) closed ||= await closedTo(ctx, reads, who);
    if (!closed) continue;
    const t = findTask(ctx.db, id);
    along.push({ id, title: t !== undefined && visibleTo(ctx, t) ? titleFor(ctx, t) : null, from: reads.map((r) => `${r.type}/${r.id ?? ""}/${r.person}`).sort() });
  }
  return along.sort((a, b) => (a.id < b.id ? -1 : 1));
}

/** A change to a task that is there: everybody who can open it, or could after this. */
export async function refuseChange(ctx: TasksCtx, cap: string, t: Task | undefined, input: Row): Promise<void> {
  const now = readNow(ctx, t?.id);
  const places = placesIn(input);
  if (wordy(cap, input) && now.length > 0) {
    const readers = t === undefined ? null : whoOpens(ctx, [{ type: "task", id: t.id }], t);
    if (await closedTo(ctx, now, readers)) await refuse(ctx, "who can open this task, so nothing was changed on it", now);
  }
  if (t === undefined || places.length === 0) return;
  const all = [...readFor(ctx.db, t.id), ...now];
  if (all.length > 0 && (await closedTo(ctx, all, whoOpens(ctx, places)))) await refuse(ctx, "who can open the place this task would go to, so it stays where it is", all);
}

/** The one check in front of every action on a task. */
export function wordsAsked<T extends Record<string, Handler>>(all: T): T {
  const front = (cap: string, run: Handler): Handler => async (ctx, given) => {
    if (ctx.principal.kind !== "agent") return run(ctx, given);
    const input = given as Row;
    const t = text(input.taskId) ? findTask(ctx.db, input.taskId) : undefined;
    await refuseChange(ctx, cap, t, input);
    // kept first, so a server that stops in between never holds words nobody knows the source of
    const back = t !== undefined && wordy(cap, input) ? keepRead(ctx, t.id) : () => undefined;
    try {
      return await run(ctx, given);
    } catch (e) {
      back();
      throw e;
    }
  };
  return Object.fromEntries(Object.entries(all).map(([cap, run]) => [cap, NO_WORDS.has(cap) || ASK_THEMSELVES.has(cap) ? run : front(cap, run)])) as T;
}
