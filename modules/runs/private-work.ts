// Work in a private chat, for somebody who manages runs and is not in that chat. They must be able to stop work that runs away, so they get one short line for it: which agent, since when and what it cost. Never the
// name of the chat or the run, the task, a word of it or a way into it. One function for a watcher's run and for an agent's work; who is kept out is workShut (projections.ts).
import { askChats, asksChats, chatShut, threadShut } from "./chat-door.ts";
import { findNode, isTerminal, subtreeOf, subtreeSpent, taskNodes, treeNodes } from "./node.ts";
import type { Node } from "./node.ts";
import { allActiveRuns, canSee, findRun, foldedFor, holdsAll, mayManage, raise, seesWork, workShut } from "./projections.ts";
import type { ResourceRef, Run, RunsCtx } from "./projections.ts";

export interface PrivateLine {
  runId: string;
  agentId?: string;
  agentName?: string;
  startedAt: number;
  usdMicros: number;
}
const rootOf = (ctx: RunsCtx, n: Node): Node => (n.id === n.rootRun ? n : (findNode(ctx.db, n.rootRun) ?? n));
const askAll = (ctx: RunsCtx, nodes: readonly Node[]): Promise<void> =>
  askChats(
    ctx,
    nodes.map((n) => n.id),
    nodes.flatMap((n) => n.threadId ?? []),
  );

/** The nodes of a tree that work in a chat the caller is kept out of: left out of whatever a person reads of the tree. */
export async function shutNodes(ctx: RunsCtx, rootRun: string): Promise<Set<string>> {
  if (!asksChats(ctx)) return new Set();
  const nodes = treeNodes(ctx.db, rootRun);
  await askAll(ctx, nodes);
  const root = nodes.find((n) => n.id === rootRun);
  return new Set(nodes.filter((n) => workShut(ctx, n, root)).map((n) => n.id));
}

/** Is this work in a chat that keeps the caller out? The door asks it (invoke.ts), so that a refusal says the same as for work that does not exist. */
export async function shutToMe(ctx: RunsCtx, id: string): Promise<boolean> {
  const n = findNode(ctx.db, id);
  if (n) {
    const root = rootOf(ctx, n);
    await askAll(ctx, [n, root]);
    return workShut(ctx, n, root);
  }
  await askChats(ctx, [id]);
  return chatShut(ctx, id);
}

/** How much of this work the caller sees: all of it; that it goes on and how far, because they are in the chat it works in; or nothing. The chats were asked before. */
export function sightOf(ctx: RunsCtx, n: Node, root: Node): "all" | "part" | "none" {
  if (workShut(ctx, n, root)) return "none";
  if (seesWork(ctx, root)) return "all";
  const thread = root.threadId ?? n.threadId;
  const inChat =
    thread !== undefined &&
    !threadShut(ctx, thread) &&
    ctx.authorize?.({ perm: null, level: "view" }, { type: "thread", id: thread }).effect === "allow";
  return inChat ? "part" : "none";
}

/**
 * Is this work there, and may the caller know of it? The door asks it of every run a call names, so that each action answers as for a run that is not there. An agent goes on with the work that is its own, and whoever
 * manages runs may stop what they can not see.
 */
export async function sightByMe(ctx: RunsCtx, i: { runId: string; stops?: boolean; agent?: string }): Promise<"open" | "shut" | "gone"> {
  const n = findNode(ctx.db, i.runId);
  const run = findRun(ctx.db, i.runId);
  if (!n && !run) return "gone";
  const root = n && rootOf(ctx, n);
  await (n && root ? askAll(ctx, [n, root]) : askChats(ctx, [i.runId]));
  if (i.stops === true && stopsFromOutside(ctx, i.runId)) return "open";
  if (n && root && sightOf(ctx, n, root) !== "none") return "open";
  if (n && root && i.agent !== undefined && n.whoId === i.agent) return workShut(ctx, n, root) ? "shut" : "open";
  return run !== undefined && canSee(ctx, run) ? "open" : "shut";
}

/** Where this work is filed: its chat, and what it is about (a project, a task), its own or that of the work above it. A wait for it is filed there too, so whoever may not see the work does not see who waits for it; only the wait of an agent in a chat stays with that chat (waitFor). */
export function homeOf(ctx: RunsCtx, id: string): { threadId?: string; subject?: ResourceRef } {
  const n = findNode(ctx.db, id);
  const root = n && rootOf(ctx, n);
  const run = findRun(ctx.db, id) ?? (root && findRun(ctx.db, root.id));
  let about = run;
  for (let up = 0; about && !about.subject && about.parentRun && up < 32; up++) about = findRun(ctx.db, about.parentRun);
  const threadId = ctx.runChats?.of(id) ?? n?.threadId ?? root?.threadId ?? run?.threadId;
  return { ...(threadId ? { threadId } : {}), ...(about?.subject ? { subject: about.subject } : {}) };
}

/** A chat the caller names to file work in must be one they can open; one that is not there answers the same. */
export async function needChats(ctx: RunsCtx, ids: readonly (string | undefined)[]): Promise<void> {
  const named = ids.filter((id) => id !== undefined);
  await askChats(ctx, [], named);
  if (named.some((id) => threadShut(ctx, id))) raise(ctx, "permission.not_found", "That chat is not available.");
}

/** Is this work in a chat that keeps this person (or agent) out now? For what the server does later in their name: a wait they made while they were in the chat. */
export async function shutTo(ctx: RunsCtx, who: string, id: string): Promise<boolean> {
  const kind = who.startsWith("usr_") ? "person" : who.startsWith("agt_") ? "agent" : undefined;
  if (kind === undefined) return false;
  const { actingFor: _a, chatsAsked: _c, ...rest } = ctx; // judged as themselves, and asked afresh
  return shutToMe({ ...rest, principal: { kind, id: who } }, id);
}

/** May the caller stop this work, though its chat keeps them out? The chats were asked before (withChats). */
export function stopsFromOutside(ctx: RunsCtx, id: string): boolean {
  const n = findNode(ctx.db, id);
  const manages = (r: Pick<Run, "id" | "owner">): boolean => holdsAll(ctx) || mayManage(ctx, r);
  if (n) return workShut(ctx, n, rootOf(ctx, n)) && manages(n);
  const run = findRun(ctx.db, id);
  return run !== undefined && chatShut(ctx, id) && foldedFor(ctx, run) && manages(run);
}

/** The live work of everybody, or of one person (whose), split for the caller: what they may see, and one line for each piece of work in a chat that keeps them out. Somebody's own agent work outside a chat is in neither: it is only counted. */
export async function privateWork(
  ctx: RunsCtx,
  live: readonly Node[],
  whose?: string,
): Promise<{ rows: Node[]; lines: PrivateLine[] }> {
  if (!asksChats(ctx)) return { rows: [...live], lines: [] };
  await askAll(ctx, live.flatMap((n) => [n, rootOf(ctx, n)]));
  const rows: Node[] = [];
  const tops = new Map<string, Node>();
  const told = new Set<string>(); // the runs whose turn has a line of its own: stopping the turn ends its run
  for (const n of live) {
    const root = rootOf(ctx, n);
    if (workShut(ctx, n, root)) {
      if (n.kind === "wait") continue; // it sleeps and costs nothing, so there is nothing to stop
      const top = topOf(ctx, n, root);
      tops.set(top.id, top);
      const run = (n.origin as { forRun?: string } | undefined)?.forRun;
      if (run !== undefined) told.add(run);
    } else if (whose !== undefined || (seesWork(ctx, root) && seesWork(ctx, n))) rows.push(n);
  }
  // an automation is a Run with no place in the tree of agent work
  const runs = allActiveRuns(ctx.db).filter(
    (r) => (whose === undefined || r.owner === whose) && findNode(ctx.db, r.id) === undefined,
  );
  await askChats(
    ctx,
    runs.map((r) => r.id),
  );
  const lines = [
    ...[...tops.values()].filter((n) => !told.has(n.id)).map((n) => lineOf(ctx, n)),
    ...runs.filter((r) => !told.has(r.id) && chatShut(ctx, r.id) && foldedFor(ctx, r)).map((r) => ({ runId: r.id, ...agentOf(r), startedAt: r.startedAt, usdMicros: Math.round(r.costMicros) })),
  ];
  return { rows, lines: lines.sort((a, b) => b.startedAt - a.startedAt) };
}

const TASK_PAGE = 200;
/** Whole tasks, the ended ones too, as far as the caller may see them. Read on until the list is full, so tasks in a chat that keeps them out never push others off it. They get no line: that line is there to stop work. */
export async function tasksSeen(ctx: RunsCtx, whose: string | undefined, limit: number): Promise<Node[]> {
  const seen: Node[] = [];
  for (let from = 0; seen.length < limit; from += TASK_PAGE) {
    const page = taskNodes(ctx.db, whose, TASK_PAGE, from);
    if (asksChats(ctx)) await askAll(ctx, page);
    seen.push(...page.filter((n) => (whose === undefined ? seesWork(ctx, n) : !workShut(ctx, n))));
    if (page.length < TASK_PAGE) break;
  }
  return seen.slice(0, limit);
}

/** The highest node above this one that still works and is shut too: stopping it stops all of it. */
function topOf(ctx: RunsCtx, n: Node, root: Node): Node {
  let top = n;
  for (let at: Node | undefined = n; at !== undefined; at = at.parentRun ? findNode(ctx.db, at.parentRun) : undefined)
    if (!isTerminal(at.status) && workShut(ctx, at, root)) top = at;
  return top;
}
const agentOf = (r: Run | undefined): { agentId?: string } =>
  r?.subject?.type === "agent" ? { agentId: r.subject.id } : {};
function lineOf(ctx: RunsCtx, n: Node): PrivateLine {
  const worker = subtreeOf(ctx.db, n.id).find((x) => x.whoKind === "agent" && x.whoId !== undefined);
  return {
    runId: n.id,
    ...(worker?.whoId === undefined ? agentOf(findRun(ctx.db, n.id)) : { agentId: worker.whoId }),
    ...(worker?.whoName === undefined ? {} : { agentName: worker.whoName }),
    startedAt: n.startedAt,
    usdMicros: subtreeSpent(ctx.db, n.id).usdMicros,
  };
}
