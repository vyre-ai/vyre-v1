// Who will read the task on a Gate card, in words for the card and by id for the check at Allow.
import type { GateCtx } from "../projections.ts";
import { chatReaders } from "./chat-readers.ts";
import { readerNames } from "./reader-names.ts";
import { openersOf, type Place } from "./openers.ts";

export interface TaskReaders {
  names: string[];
  openers?: string[];
}

type Named = { kind?: unknown; id?: unknown };
/** What says who can read a task: the one about to be made, or the one already there that is about to be changed. */
type ReadTask = { createdBy?: unknown; assigned?: Named; reviewer?: Named; approver?: Named; fields?: { project?: unknown }; recordId?: unknown; parentTaskId?: unknown; source?: { kind?: unknown; id?: unknown } };

/** Whether a task would now be read by somebody the card did not tell of: a new word, or a new person, also one who has the name of somebody already on it. */
export function moreReaders(told: { readers?: string[] | undefined; openers?: string[] | undefined }, now: TaskReaders | undefined): boolean {
  if (!told.readers || !now) return false;
  const words = new Set(told.readers);
  if (now.names.some((n) => !words.has(n))) return true;
  const ids = told.openers && new Set(told.openers);
  return ids !== undefined && now.openers?.some((id) => !ids.has(id)) === true;
}

/** The places this call files a task in or links it to. */
function placesIn(input: unknown): Place[] {
  const i = (input ?? {}) as ReadTask;
  return [
    ...(typeof i.recordId === "string" ? [{ record: i.recordId }] : []),
    ...(typeof i.parentTaskId === "string" ? [{ task: i.parentTaskId }] : []),
    ...(typeof i.fields?.project === "string" ? [{ project: i.fields.project }] : []),
  ];
}

/** The groups and roles named on the task or being given it: joining one is a new way to read it. */
function seatsIn(...named: (Named | undefined)[]): Place[] {
  return named.flatMap((s) => ((s?.kind === "group" || s?.kind === "role") && typeof s.id === "string" ? [{ seat: { kind: s.kind, id: s.id } }] : []));
}

/** A card names a few readers and counts the rest. */
export function fewNames(names: readonly string[]): string[] {
  return names.length > 9 ? [...names.slice(0, 8), `${names.length - 8} others`] : [...names];
}

/** Who will read the task on this card. A task asked for in a chat is read by the person asked and everybody named on it, and, once it is filed in a place, by everyone who can open that place. One from an app outside has no chat, so it is open to whoever can open the place it is filed in, or to everybody. A change is read by whoever reads the task it changes. */
export async function taskReaders(ctx: GateCtx, cap: string, input: unknown, threadId: string | undefined, asker: string | undefined): Promise<TaskReaders | undefined> {
  let t = (input ?? {}) as ReadTask;
  // every other task action on a task that is there: giving it, a note on it, linking it, moving it
  const changes = cap !== "tasks.create" && cap.startsWith("tasks.") && typeof (input as { taskId?: unknown } | null)?.taskId === "string";
  const opens =
    cap === "tasks.links.add" && t.recordId !== undefined ? "everyone who can open the record it is linked to"
    : cap === "tasks.update" && (t.recordId !== undefined || t.parentTaskId !== undefined || t.fields?.project !== undefined) ? "everyone who can open the place it moves to"
    : undefined;
  const gets = changes ? await givenTo(ctx, input) : {};
  let inChat = threadId !== undefined;
  let shared: string[] = [];
  if (changes) {
    const there = await taskNow(ctx, (input as { taskId?: unknown } | null)?.taskId);
    const also = opens ? [opens] : [];
    if (!there) return { names: ["everyone who can already see this task", ...also] };
    shared = [...(await sharedWith(ctx, (input as { taskId?: unknown }).taskId)), ...Object.values(gets), ...also];
    t = there;
    inChat = there.source?.kind === "chat";
  } else if (cap !== "tasks.create") return undefined;
  const chatId = !changes && threadId !== undefined ? threadId : t.source?.kind === "chat" && typeof t.source.id === "string" ? t.source.id : undefined;
  const from = chatId === undefined ? { words: t.source?.kind === "run" ? ["everyone who can open the run it came from"] : [], who: [] } : await chatReaders(ctx, asker, chatId);
  const fromNames = await readerNames(ctx, from.who);
  const filed = t.recordId !== undefined || t.parentTaskId !== undefined || t.fields?.project !== undefined;
  // a task a person makes that is filed nowhere is for them and the people on it. An agent's task and a run's task are not (host/src/gateway/task-alone.ts)
  const toAll = t.source?.kind === "run" || [t.assigned, t.reviewer, t.approver].some((s) => s?.kind === "agent") || (changes && !String(t.createdBy).startsWith("usr_"));
  if (!inChat && !filed && toAll) return { names: ["everyone in the Space"] };
  const named = [t.assigned, t.reviewer, t.approver].flatMap((s) => (typeof s?.kind === "string" && typeof s.id === "string" ? [{ kind: s.kind, id: s.id }] : []));
  const namedNow = await readerNames(ctx, named);
  // a task that is there can lie where its slots no longer say: under an agent that had it, or in a project it was taken out of. So the card asks who opens it now, and names them
  const more = changes && !filed && !toAll ? await alsoOpen(ctx, asker, (input as { taskId: string }).taskId, named, from.words.includes("everyone in the Space")) : [];
  const names = ["You", ...namedNow, ...(filed ? ["everyone who can open the place it is filed in"] : []), ...new Set([...from.words, ...fromNames, ...shared, ...more].filter((n) => !namedNow.includes(n)))];
  if (names.includes("everyone in the Space")) return { names };
  // the people behind those words, by id: a yes is not carried out once somebody new can open any of these
  const run = !changes && t.source?.kind === "run" && typeof t.source.id === "string" ? [{ run: t.source.id }] : [];
  const to = !changes || opens ? placesIn(input) : [];
  const here = changes ? [{ task: (input as { taskId: string }).taskId }] : [];
  const i = (input ?? {}) as ReadTask & { to?: Named };
  const seats = seatsIn(i.to, i.assigned, i.reviewer, i.approver, t.assigned, t.reviewer, t.approver);
  const openers = await openersOf(ctx, asker, [...(chatId === undefined ? [] : [{ chat: chatId }]), ...here, ...to, ...run, ...seats]);
  return { names, ...(openers ? { openers } : {}) };
}
/** Who opens a task now besides the person asked and those on it, by name. `guestsOnly`: the card already says everyone in the Space, which covers every member and no guest. */
async function alsoOpen(ctx: GateCtx, asker: string | undefined, taskId: string, named: readonly { kind: string; id: string }[], guestsOnly: boolean): Promise<string[]> {
  const open = (await openersOf(ctx, asker, [{ task: taskId }])) ?? [];
  const on = (id: string): boolean => named.some((s) => s.id === id || ((s.kind === "group" || s.kind === "role") && ctx.inSeat?.({ kind: s.kind, id: s.id }, id) === true));
  const others = open.filter((id) => id !== asker && !on(id));
  const shown = guestsOnly ? (await Promise.all(others.map(async (id) => ((await isGuest(ctx, id)) ? [id] : [])))).flat() : others;
  return readerNames(ctx, shown.map((id) => ({ kind: "person", id })));
}
/** Somebody whose only role is guest. When that cannot be read they count as one, so the card names them. */
async function isGuest(ctx: GateCtx, id: string): Promise<boolean> {
  try {
    const roles = ((await ctx.call?.("access.principals.get", { principal: { kind: "person", id } })) as { principal?: { roles?: unknown } } | null | undefined)?.principal?.roles;
    return !Array.isArray(roles) || (roles.length > 0 && roles.every((r) => r === "rol_guest"));
  } catch {
    return true;
  }
}
/** Who a task is being given to, by id, so the card shows their name where the input has the id. */
export async function givenTo(ctx: GateCtx, input: unknown): Promise<Record<string, string>> {
  const to = (input as { to?: Named } | null)?.to;
  if (typeof to?.kind !== "string" || typeof to.id !== "string") return {};
  const [name] = await readerNames(ctx, [{ kind: to.kind, id: to.id }]);
  return name === undefined ? {} : { [to.id]: name };
}
/** Who a task was opened to by name, besides those on it. When that cannot be read, the card says there may be others. */
async function sharedWith(ctx: GateCtx, taskId: unknown): Promise<string[]> {
  try {
    const r = (await ctx.call?.("access.shares_of", { resource: { type: "task", id: taskId } })) as { shares?: { grant?: { subject?: Named; resource?: Named }; through?: string }[] } | null | undefined;
    if (!r?.shares) return ["others who can already see this task"];
    // shared on this task itself: what comes from the whole Space or from its place is not somebody this task was given to
    const here = r.shares.filter((s) => s.through !== "owner" && s.grant?.resource?.id === taskId);
    return await readerNames(ctx, here.flatMap((s) => (typeof s.grant?.subject?.kind === "string" && typeof s.grant.subject.id === "string" ? [{ kind: s.grant.subject.kind, id: s.grant.subject.id }] : [])));
  } catch {
    return ["others who can already see this task"];
  }
}
async function taskNow(ctx: GateCtx, taskId: unknown): Promise<ReadTask | undefined> {
  if (typeof taskId !== "string") return undefined;
  try {
    return ((await ctx.call?.("tasks.get", { taskId })) as { task?: ReadTask } | null | undefined)?.task;
  } catch {
    // a task that cannot be read: the card still says it is already there, and names nobody
    return undefined;
  }
}
