// Thread reads and housekeeping (spec 2.5, 3.2; ARCH 6.1): get, list, close, reopen, rename, agents, members, work folder, plan mode, read cursor.
//   The pipeline has already checked the capability level on the thread. Here a private chat (or Ask pane) also answers to its members, so another person gets "not found", never "not yours".
//   The read cursor lives in chat_thread_read (one row per thread and person). Channels count unread messages from it through unreadOf.
import { markHidingOff } from "./hiding.ts";
import { answersAt } from "./answers-at.ts";
import { keepFolderBy } from "./folder-by.ts";
import { isMainChat } from "./agent-main.ts";
import { owedCards } from "./owed.ts";
import { refuseClosedWords } from "./card-check.ts";
import { broughtBack } from "./channel-agent-out.ts";
import {
  addAgent,
  addMember,
  agentsOf,
  askerOf,
  channelBy,
  encOf,
  ensure,
  isMember,
  membersOf,
  raise,
  refOf,
  threadBy,
  threadOut,
  startedFrom,
  typedBy,
} from "../projections.ts";
import { messageAsMe } from "./floor.ts";
import { refuseUnseenAgents } from "../projections.ts";
import type { ChatCtx, Mode, ThreadKind, ThreadRec } from "../projections.ts";
import { isHostService } from "../../../lib/trust.ts";
import { givenTo } from "./given.ts";
import { plainWords } from "../../../lib/helper-result.ts";
import { attachReach } from "./reach-attach.ts";
import { canSpeak, channelManageDenied, isPrivateRoot, mayGovernChannel, leadRefusal, mayLetSelfIn, mustChooseLead, rootOf } from "./may-read.ts";
import { floorOfPerson, readFloor } from "./floor.ts";
import { mentions } from "./pace.ts";
import { lineWithoutKeys } from "./pasted.ts";
import { applyMode } from "./modes.ts";
import { load, out, touch } from "./load.ts";
import { followMode, placeOf } from "./follow.ts";
import { markRenamed, forgetNameBeforeAgent, keepNameBeforeAgent, nameBeforeAgent } from "./title-state.ts";
import { linkProject, mustSeePlace, projectFor, setProjectOf } from "./link.ts";
import { listWithState } from "./line.ts";
import { letGuestIn } from "./guest-in.ts";
import { notHere, refuseGone } from "./still-here.ts";
import { closingBy, markDone, reopenThread } from "./done.ts";
import type { Closing } from "./done.ts";
import { grantsOf, leaveThreads, revokeGrants, shareOwnedWith, trashOwned } from "./owned.ts";
import { endManaging, noteLeft, sayLetIn } from "./taken-out.ts";

type Row = Record<string, unknown>;
const MAX_AGENTS = 20;
const MAX_TITLE = 200;
const DEFAULT_LIMIT = 50;
const KINDS: readonly ThreadKind[] = ["chat", "channel", "thread", "ask", "run", "helper", "console"];

// ---- the read cursor table --------------------------------------------------------------------------------------------------------------------------

const READ_TABLE =
  'CREATE TABLE IF NOT EXISTS "chat_thread_read" ("thread" TEXT NOT NULL, "principal" TEXT NOT NULL, "seq" INTEGER NOT NULL DEFAULT 0, PRIMARY KEY ("thread", "principal"))';
const readReady = new WeakSet<object>();

/** Make sure chat_thread_read exists. Runs the CREATE once per database handle, on first use. */
export function ensureReadTable(ctx: Pick<ChatCtx, "db">): void {
  if (readReady.has(ctx.db)) return;
  ctx.db.run(READ_TABLE);
  readReady.add(ctx.db);
}

/** How far a person has read a thread (0 when never). */
function cursorOf(ctx: Pick<ChatCtx, "db">, threadId: string, person: string): number {
  const r = (
    ctx.db.all("SELECT seq FROM chat_thread_read WHERE thread = ? AND principal = ?", threadId, person) as Row[]
  )[0];
  return r ? Number(r["seq"]) : 0;
}

/** Messages after the person's read cursor, not written by the person. Channels use this for their unread count. */
export function unreadOf(ctx: Pick<ChatCtx, "db">, threadId: string, person: string): number {
  ensureReadTable(ctx);
  const n = (
    ctx.db.all(
      'SELECT COUNT(*) AS n FROM chat_message WHERE "thread" = ? AND threadSeq > ? AND author <> ? AND deleted_at IS NULL',
      threadId,
      cursorOf(ctx, threadId, person),
      person,
    ) as Row[]
  )[0]?.["n"];
  return Number(n ?? 0);
}

// ---- reads ------------------------------------------------------------------------------------------------------------------------------------------

export async function get(ctx: ChatCtx, input: { threadId: string }) {
  const t = load(ctx, input.threadId);
  const { thread } = out(ctx, t.id);
  const before = nameBeforeAgent(ctx.db, t.id);
  const named = before === undefined || before === thread.title ? thread : { ...thread, renamedFrom: before };
  await markHidingOff(ctx, [named]);
  return { thread: named };
}

/**
 * What the person behind this call typed in private, for the Forum to compare a post with. No other module, person or agent gets it. Left out is what they just asked the posting agent for: their newest line in the chat that
 * posts, or, where they typed nothing there (a helper, a chat an agent started), in the nearest chat it was started from. Only that one line, so a private line typed somewhere else is never taken for the request; with no
 * such chat, nothing is left out.
 */
export async function privateTyped(ctx: ChatCtx, input: { threadId?: string }) {
  if (ctx.callerModule !== "forum") raise(ctx, "permission.no_grant", "Only the Forum reads this.");
  ensure(ctx.db);
  const closed = new Map<string, boolean>();
  const typed = typedBy(ctx.db, askerOf(ctx));
  const where = typed.map((l) => l.threadId);
  let asked = -1;
  const seen = new Set<string>();
  for (let at = input.threadId; asked === -1 && at !== undefined && !seen.has(at); at = startedFrom(ctx.db, at)) {
    seen.add(at);
    asked = where.lastIndexOf(at);
  }
  const lines: { threadId: string; text: string }[] = [];
  for (const [i, { threadId, text, open, projectId }] of typed.entries()) {
    if (i === asked) continue;
    if (projectId !== undefined && !closed.has(projectId)) closed.set(projectId, await projectClosed(ctx, projectId));
    if (projectId !== undefined ? closed.get(projectId) === true : !open) lines.push({ threadId, text });
  }
  return { lines };
}

/** Did somebody close this project to the people they add? One that can not be looked up counts as closed. */
async function projectClosed(ctx: ChatCtx, projectId: string): Promise<boolean> {
  if (!ctx.call) return true;
  try {
    const { project } = (await ctx.call("projects.get", { projectId })) as { project?: { recordId?: string } };
    if (!project?.recordId) return true;
    const { audience } = (await ctx.call("access.shares_of", { resource: { type: "record", id: project.recordId } })) as { audience?: string };
    return audience === "added";
  } catch {
    return true;
  }
}

/**
 * For the host's clean-up jobs (the stale-hold sweep): does the chat still exist, and is it closed. The system principal may not read a private chat (load answers not_found), and "I may not see it" is not "it is gone",
 * so this answers from the row itself and returns nothing else: no title, members or text. People and agents get nothing from it.
 */
export async function openState(ctx: ChatCtx, input: { threadId: string }) {
  ensure(ctx.db);
  if (!isHostService(ctx.principal))
    raise(ctx, "permission.no_grant", "Only the Space itself asks whether a chat is still open.");
  const t = threadBy(ctx.db, input.threadId);
  return { exists: t !== null, closed: t !== null && t.closedAt !== undefined && t.closedAt !== null };
}

export interface ListInput {
  kind?: string[];
  folderId?: string;
  parentThreadId?: string;
  recordId?: string;
  limit?: number;
  cursor?: string;
  /** only the threads the asker is in */
  mine?: boolean;
  /** newest first by when the thread started (the default), or by its latest message */
  order?: "created" | "latest";
  /** leave out threads tied to these kinds of object (scopeType) */
  exceptScope?: string[];
}

export async function list(ctx: ChatCtx, input: ListInput) {
  ensure(ctx.db);
  for (const k of input.kind ?? [])
    if (!KINDS.includes(k as ThreadKind))
      raise(ctx, "validation.bad_input", "That is not a kind of chat.", { kind: k });
  const limit = input.limit ?? DEFAULT_LIMIT;
  if (!Number.isInteger(limit) || limit < 1 || limit > 500)
    raise(ctx, "validation.bad_input", "The limit is between 1 and 500.");
  if (input.order !== undefined && input.order !== "created" && input.order !== "latest")
    raise(ctx, "validation.bad_input", "Order by created or latest.");
  const asker = askerOf(ctx);
  const where = ["t.deleted_at IS NULL"];
  const args: unknown[] = [];
  if (input.kind !== undefined && input.kind.length > 0) {
    where.push(`t.kind IN (${input.kind.map(() => "?").join(", ")})`);
    args.push(...input.kind);
  }
  if (input.folderId !== undefined) {
    where.push("t.folderId = ?");
    args.push(input.folderId);
  }
  if (input.parentThreadId !== undefined) {
    where.push("t.parentThreadId = ?");
    args.push(input.parentThreadId);
  }
  if (input.recordId !== undefined) {
    where.push("t.recordId = ?");
    args.push(input.recordId);
  }
  if (input.mine === true) {
    where.push("t.id IN (SELECT thread FROM chat_thread_member WHERE principal = ? AND deleted_at IS NULL)");
    args.push(asker);
  }
  const except = (input.exceptScope ?? []).filter((x) => x !== "");
  if (except.length > 0) {
    where.push(`(t.scopeType IS NULL OR t.scopeType NOT IN (${except.map(() => "?").join(", ")}))`);
    args.push(...except);
  }
  // With no filter the list is the sidebar: only listed threads. A filter reaches the unlisted ones (Ask panes, runs, inline threads).
  if (args.length === 0) where.push("t.listed = 1");
  // the latest message decides the order of the Threads page: a thread with a new reply comes to the top
  const order =
    input.order === "latest"
      ? 'COALESCE((SELECT MAX(m."createdAt") FROM chat_message m WHERE m."thread" = t.id AND m.deleted_at IS NULL), t.createdAt) DESC, t.id DESC'
      : "t.createdAt DESC, t.id DESC";
  const rows = ctx.db.all(
    `SELECT t.id AS id FROM chat_thread t WHERE ${where.join(" AND ")} ORDER BY ${order} LIMIT 5000`,
    ...args,
  ) as Row[];
  const seen: ThreadRec[] = [];
  for (const r of rows) {
    const t = threadBy(ctx.db, String(r["id"]))!;
    if (canSpeak(ctx, t)) seen.push(t);
  }
  let from = 0;
  if (input.cursor !== undefined) {
    const at = seen.findIndex((t) => t.id === input.cursor);
    if (at < 0) raise(ctx, "validation.bad_input", "That cursor is not from this list.");
    from = at + 1;
  }
  const page = seen.slice(from, from + limit);
  const more = from + limit < seen.length;
  const lines: NewestLine[] = [];
  const shown = page.map((t) => listRow(ctx, t, asker, lines));
  await markHidingOff(ctx, shown);
  // the newest line can name a task or a file the asker may not open: one check for the whole page
  for (const l of await attachReach(ctx, lines)) {
    const line = plainWords(l.body)
      .split("\n")
      .map((x) => x.trim())
      .find((x) => x !== "");
    if (line) l.row["preview"] = line.length > 140 ? `${line.slice(0, 139)}…` : line;
  }
  return {
    threads: shown,
    total: seen.length,
    ...(more ? { next: page[page.length - 1]!.id } : {}),
  };
}

interface NewestLine {
  row: Record<string, unknown>;
  kind: string;
  body: string;
  blocks: unknown;
}

/** One row of threads.list: the thread, and for an inline thread what the asker sees of it (what is new, who wrote, where it hangs, the newest line). */
function listRow(ctx: ChatCtx, t: ThreadRec, asker: string, lines: NewestLine[]): Record<string, unknown> {
  const row = threadOut(ctx.db, t);
  if (t.kind !== "thread") return row;
  const inIt = isMember(ctx.db, t.id, asker);
  const mode = followMode(ctx, t.id, asker);
  row["unread"] = mode === "mute" ? 0 : unreadOf(ctx, t.id, asker);
  row["following"] = inIt && mode !== "mute";
  if (inIt && mode === "mute") row["muted"] = true;
  const authors = ctx.db.all(
    'SELECT author FROM chat_message WHERE "thread" = ? AND deleted_at IS NULL GROUP BY author ORDER BY MAX(threadSeq) DESC LIMIT 3',
    t.id,
  ) as Row[];
  row["repliers"] = authors.map((r) => refOf(String(r["author"])));
  if (t.parentThreadId !== undefined) row["parentTitle"] = placeOf(ctx, t);
  // the newest line, where the server may read it: never a private chat's
  if (encOf(ctx.db, t) === 0) {
    const last = (
      ctx.db.all(
        'SELECT kind, body, blocks FROM chat_message WHERE "thread" = ? AND deleted_at IS NULL AND COALESCE(blocks, \'\') NOT LIKE \'%"type":"card_answer"%\' ORDER BY threadSeq DESC LIMIT 1',
        t.id,
      ) as Row[]
    )[0];
    if (last) {
      let blocks: unknown = [];
      try {
        blocks = JSON.parse(String(last["blocks"] ?? "[]"));
      } catch {
        blocks = [];
      }
      lines.push({ row, kind: String(last["kind"]), body: String(last["body"] ?? ""), blocks });
    }
  }
  return row;
}

// ---- close and reopen -------------------------------------------------------------------------------------------------------------------------------

export async function close(ctx: ChatCtx, input: { threadId: string; how?: Closing; result?: string }) {
  const t = load(ctx, input.threadId);
  const how = closingBy(ctx, input.how);
  if (t.closedAt !== undefined) return out(ctx, t.id);
  if (t.kind === "channel") raise(ctx, "validation.bad_input", "A channel is archived, not closed.");
  // work that is done settles what it asked itself; a person closing a thread with a question open has not answered it
  if (how === "person" && owedCards(ctx.db.all("SELECT data FROM chat_block WHERE thread = ? AND state = 'waiting'", t.id)).length > 0) {
    raise(ctx, "validation.bad_input", "Something in this chat still waits for an answer. Answer it first.");
  }
  markDone(ctx, t, how, input.result);
  return out(ctx, t.id);
}

export async function reopen(ctx: ChatCtx, input: { threadId: string }) {
  const t = load(ctx, input.threadId);
  if (t.closedAt === undefined) return out(ctx, t.id);
  reopenThread(ctx, t, ctx.principal.kind === "person" ? "person" : "wake");
  return out(ctx, t.id);
}

// ---- title, folder, plan mode -----------------------------------------------------------------------------------------------------------------------

export async function update(ctx: ChatCtx, input: { threadId: string; title: string }) {
  load(ctx, input.threadId);
  const title = (await lineWithoutKeys(ctx, input.title)).trim().replace(/\s+/g, " ");
  const t = load(ctx, input.threadId);
  if (title === "") raise(ctx, "validation.bad_input", "Give the chat a name.");
  if (title.length > MAX_TITLE) raise(ctx, "validation.bad_input", `A name can be at most ${MAX_TITLE} characters.`);
  if (t.kind === "channel") raise(ctx, "validation.bad_input", "A channel keeps its own name.");
  if (title === t.title) return out(ctx, t.id);
  if (isMainChat(ctx.db, t)) raise(ctx, "validation.precondition_failed", "This is your chat with this agent. It keeps the agent's name.");
  touch(ctx, t.id, "title = ?", title);
  markRenamed(ctx, t.id);
  if (ctx.principal.kind === "person") forgetNameBeforeAgent(ctx.db, t.id);
  else keepNameBeforeAgent(ctx.db, t.id, t.title ?? "");
  ctx.emit("thread.updated", t.id, { threadId: t.id, fields: ["title"] });
  return out(ctx, t.id);
}

export async function setFolder(ctx: ChatCtx, input: { threadId: string; folderId: string | null }) {
  const t = load(ctx, input.threadId);
  if (input.folderId !== null && !/^fld_[a-z0-9]+$/.test(input.folderId))
    raise(ctx, "validation.bad_input", "That is not a folder.");
  mustSeePlace(ctx, input);
  // choosing the folder a chat is already in is still choosing it
  if ((input.folderId ?? undefined) === t.folderId) {
    keepFolderBy(ctx, t.id, input.folderId);
    return out(ctx, t.id);
  }
  touch(ctx, t.id, "folderId = ?", input.folderId);
  keepFolderBy(ctx, t.id, input.folderId);
  ctx.emit("thread.updated", t.id, { threadId: t.id, fields: ["folderId"] });
  return out(ctx, t.id);
}

/** The older on or off switch. On is Plan. Off leaves Plan for Ask first; a chat that is on Auto is not in plan mode, so off leaves it alone. */
export async function setPlanMode(ctx: ChatCtx, input: { threadId: string; planMode: boolean }) {
  const t = load(ctx, input.threadId);
  if (typeof input.planMode !== "boolean") raise(ctx, "validation.bad_input", "Plan mode is on or off.");
  if (input.planMode) applyMode(ctx, t, "plan");
  else if (t.mode === "plan") applyMode(ctx, t, "ask");
  return out(ctx, t.id);
}

// ---- agents -----------------------------------------------------------------------------------------------------------------------------------------

/** An agent changes the line-up only as the lead of the thread (and may always remove itself). */
export function agentMayChange(ctx: ChatCtx, t: ThreadRec, removing?: string): boolean {
  if (ctx.principal.kind !== "agent") return true;
  if (removing === ctx.principal.id) return true;
  return agentsOf(ctx.db, t.id).some((a) => a.agentId === ctx.principal.id && a.mode === "lead");
}

export async function addAgentTo(ctx: ChatCtx, input: { threadId: string; agentId: string; mode?: Mode }) {
  const t = load(ctx, input.threadId);
  if (!input.agentId.startsWith("agt_"))
    raise(ctx, "validation.bad_input", "That is not an agent.", { agentId: input.agentId });
  if (input.mode !== undefined && input.mode !== "lead" && input.mode !== "listen")
    raise(ctx, "validation.bad_input", "An agent leads or listens.");
  if (!agentMayChange(ctx, t))
    raise(ctx, "permission.role_lacks_permission", "Only the lead agent of a chat adds agents to it.");
  if (t.closedAt !== undefined) raise(ctx, "validation.precondition_failed", "This chat is closed. Reopen it first.");
  await refuseUnseenAgents(ctx, [input.agentId]);
  const now = agentsOf(ctx.db, t.id);
  const by = askerOf(ctx);
  const have = now.find((a) => a.agentId === input.agentId);
  // The only agent leads; later ones listen, and so does anyone added to a channel or by somebody who may not choose the lead, unless the caller says otherwise.
  const mode: Mode = input.mode ?? have?.mode ?? (now.length === 0 && t.kind !== "channel" && leadRefusal(ctx, t) === undefined ? "lead" : "listen");
  if (have && have.mode === mode) return out(ctx, t.id);
  if (mode === "lead" || have?.mode === "lead") mustChooseLead(ctx, t, mode === "lead" ? undefined : input.agentId);
  if (!have && now.length >= MAX_AGENTS)
    raise(ctx, "validation.bad_input", `A chat can have at most ${MAX_AGENTS} agents.`);
  if (mode === "lead") {
    // One lead at a time: the one before steps back to listening.
    for (const a of now) if (a.mode === "lead" && a.agentId !== input.agentId) setMode(ctx, t.id, a.agentId, "listen");
  }
  if (have) setMode(ctx, t.id, input.agentId, mode);
  else if (addAgent(ctx, t.id, { agentId: input.agentId, mode, addedBy: by })) await broughtBack(ctx, t, input.agentId);
  ctx.emit("agent.engaged", t.id, { threadId: t.id, agentId: input.agentId, mode, by });
  return out(ctx, t.id);
}

export function setMode(ctx: ChatCtx, thread: string, agentId: string, mode: Mode): void {
  ctx.db.run(
    "UPDATE chat_thread_agent SET mode = ?, version = version + 1, updated_at = ? WHERE thread = ? AND agentId = ? AND deleted_at IS NULL",
    mode,
    ctx.now(),
    thread,
    agentId,
  );
}

export async function removeAgent(ctx: ChatCtx, input: { threadId: string; agentId: string }) {
  const t = load(ctx, input.threadId);
  if (!input.agentId.startsWith("agt_"))
    raise(ctx, "validation.bad_input", "That is not an agent.", { agentId: input.agentId });
  if (!agentMayChange(ctx, t, input.agentId))
    raise(ctx, "permission.role_lacks_permission", "Only the lead agent of a chat removes agents from it.");
  const have = agentsOf(ctx.db, t.id).find((a) => a.agentId === input.agentId);
  if (!have) raise(ctx, "validation.not_found", "That agent is not in this chat.");
  if (have.mode === "lead") mustChooseLead(ctx, t, input.agentId);
  // an outside agent loses what bringing it in gave it first, at once: if that cannot be done the agent stays, so no access is left behind
  await revokeGrants(ctx, t.id, input.agentId, grantsOf(ctx, t.id, input.agentId));
  ctx.db.run(
    "UPDATE chat_thread_agent SET deleted_at = ?, version = version + 1, updated_at = ? WHERE thread = ? AND agentId = ? AND deleted_at IS NULL",
    ctx.now(),
    ctx.now(),
    t.id,
    input.agentId,
  );
  ctx.emit("agent.disengaged", t.id, { threadId: t.id, agentId: input.agentId, by: askerOf(ctx) });
  // an agent the chat made for itself goes with its place in it
  if (have.owned === true) await trashOwned(ctx, [input.agentId]);
  return out(ctx, t.id);
}

// ---- members ----------------------------------------------------------------------------------------------------------------------------------------

/** Is this person the owner of the chat (the member with role owner)? */
function isOwnerOf(ctx: ChatCtx, thread: string, person: string): boolean {
  const row = (
    ctx.db.all(
      "SELECT role FROM chat_thread_member WHERE thread = ? AND principal = ? AND deleted_at IS NULL",
      thread,
      person,
    ) as Row[]
  )[0];
  return String(row?.["role"]) === "owner";
}

/** Adds a person to a chat. An agent that asks for "earlier messages" is told in one line that only a person gives them; the person added reads from now on. */
export async function membersAdd(
  ctx: ChatCtx,
  input: { threadId: string; personId: string; fromStart?: boolean; mentionedIn?: string },
) {
  const r = await membersAddAs(ctx, input);
  if (input.fromStart === true && ctx.principal.kind !== "person")
    return {
      ...(r as Record<string, unknown>),
      note: "Only a person can give earlier messages; this person reads from now on.",
    };
  return r;
}
/** Is this person in a slot of the task. Tasks seats a new holder inside the call that names them, before the grant that opens the task to them has landed (gateway/task-named.ts). */
async function onTheTask(ctx: ChatCtx, taskId: string, personId: string): Promise<boolean> {
  try {
    const got = (await ctx.call!("tasks.get", { taskId })) as { task?: Record<"assigned" | "reviewer" | "approver", { id?: string } | undefined> } | null;
    return [got?.task?.assigned, got?.task?.reviewer, got?.task?.approver].some((s) => s?.id === personId);
  } catch (e) {
    ctx.log.warn("the slots of a chat's task could not be read", { taskId, error: e instanceof Error ? e.message : String(e) });
    return false;
  }
}
async function membersAddAs(
  ctx: ChatCtx,
  input: { threadId: string; personId: string; fromStart?: boolean; mentionedIn?: string },
) {
  const t = load(ctx, input.threadId, { govern: true, lettingIn: input.personId });
  if (!input.personId.startsWith("usr_"))
    raise(ctx, "validation.bad_input", "That is not a person.", { personId: input.personId });
  const root = rootOf(ctx, t);
  // a channel's main thread takes people only through the channel's rules: the same Manage check as channels.members.add, whatever door is used
  const lettingSelfIn = input.personId === askerOf(ctx) && mayLetSelfIn(ctx);
  if (t.kind === "channel" && t.channelId !== undefined && !lettingSelfIn && channelManageDenied(ctx, t.channelId))
    raise(ctx, "permission.role_lacks_permission", "Only a channel manager adds people to a channel.");
  const asker = askerOf(ctx);
  // "Include earlier messages" is a person's choice: an agent, an outside actor or an Automation step that asks for it gets the default (reading from now on in a private chat), never more history for someone
  const explicitStart = ctx.principal.kind === "person" ? input.fromStart : undefined;
  // Owner ruling (4 Nov 2026): a private chat gains people, and becomes a group chat. The newcomer reads from now on unless the adder says "Include earlier messages"; a goal chat shows its history.
  // A channel's own people keep reading everything it holds.
  let fromStart = explicitStart ?? (!isPrivateRoot(root) || root.scopeType === "goal");
  // nobody grants more than they read themselves: "earlier messages" means from the adder's own floor (0 when the adder reads all of it)
  const adderFloor = readFloor(ctx, root);
  const known = isMember(ctx.db, t.id, input.personId);
  if (known) {
    // asked again with earlier messages on, the owner widens a person's reading, never beyond the owner's own floor. A member who is not the owner changes nobody's floor, their own included.
    if (explicitStart === true) {
      const current = floorOfPerson(ctx, root.id, input.personId);
      if (current > 0) {
        // widening someone who is already in is the owner's alone: a plain refusal, never a quiet no-op (a client shows it)
        if (!isOwnerOf(ctx, root.id, asker))
          raise(
            ctx,
            "permission.no_grant",
            "Only the owner of this chat gives earlier messages to someone who is already in it.",
          );
        if (adderFloor === 0 || adderFloor < current)
          ctx.db.run(
            "UPDATE chat_thread_member SET fromAt = ?, version = version + 1, updated_at = ? WHERE thread = ? AND principal = ? AND deleted_at IS NULL",
            adderFloor > 0 ? adderFloor : null,
            ctx.now(),
            root.id,
            input.personId,
          );
      }
    }
    return out(ctx, t.id);
  }
  // a seat in a task's chat opens nothing to somebody the task is closed to: say so, never a yes that does nothing (ticket 765)
  if (root.scopeType === "task" && root.scopeId !== undefined && ctx.mayAll?.([input.personId], { perm: null, level: "view" }, { type: "task", id: root.scopeId }) === false && !(await onTheTask(ctx, root.scopeId, input.personId)))
    raise(ctx, "validation.precondition_failed", "They can not open this task, so adding them to its chat would not let them in. Put them on the task instead.", {
      reason: "not_open_to_them",
    });
  // added from "Maya is not in this chat. Add" under the message that mentioned them: they read from that message on, and are told about it like any mention (owner, 12 Nov)
  const mentioned = input.mentionedIn !== undefined ? messageAsMe(ctx, input.mentionedIn) : null;
  if (input.mentionedIn !== undefined && (!mentioned || mentioned.thread !== t.id))
    raise(ctx, "validation.bad_input", "That message is not in this chat.", { mentionedIn: input.mentionedIn });
  // only a real mention tells anyone they were mentioned: the message's own chips, never a name in its words, never the adder's say-so
  if (mentioned && !mentions(ctx, mentioned.id, input.personId))
    raise(ctx, "validation.bad_input", "That message does not mention them.", {
      mentionedIn: input.mentionedIn,
      personId: input.personId,
    });
  if (input.personId !== asker) refuseGone(ctx, await notHere(ctx, [input.personId]));
  // a guest added to a channel gets the access with it, and reads from now on unless earlier messages were asked for
  const guest =
    t.kind === "channel" && t.channelId !== undefined
      ? await letGuestIn(ctx, { channelId: t.channelId, mainThread: t.id }, input.personId, undefined)
      : false;
  if (guest && explicitStart === undefined) fromStart = false;
  addMember(ctx, t.id, input.personId);
  // an agent's look at the Forum is in no list only while nobody but its own person reads it (thread.ts)
  if (t.kind === "chat" && t.scopeType === "forum" && !t.listed) {
    ctx.db.run("UPDATE chat_thread SET listed = 1, version = version + 1, updated_at = ? WHERE id = ?", ctx.now(), t.id);
    ctx.emit("thread.updated", t.id, { threadId: t.id, fields: ["listed"] });
  }
  // the newcomer's floor: now (or the mentioning message) unless earlier messages were asked for, and then the adder's own floor; never earlier than what the adder reads
  const from = !fromStart ? (mentioned ? mentioned.createdAt : ctx.now()) : adderFloor;
  if (from > 0)
    ctx.db.run(
      "UPDATE chat_thread_member SET fromAt = ? WHERE thread = ? AND principal = ? AND deleted_at IS NULL",
      !fromStart ? Math.max(from, adderFloor) : from,
      t.id,
      input.personId,
    );
  if (input.personId === asker && t.kind === "channel" && t.channelId !== undefined && channelBy(ctx.db, t.channelId)?.visibility === "invite")
    await sayLetIn(ctx, t.id, asker);
  // the agents this chat made for itself are visible to everyone who reads the chat
  await shareOwnedWith(ctx, t.id, input.personId);
  ctx.emit("channel.member_added", input.personId, {
    personId: input.personId,
    by: askerOf(ctx),
    threadId: t.id,
    ...(t.channelId !== undefined ? { channelId: t.channelId } : {}),
  });
  if (mentioned && mentioned.author !== input.personId)
    ctx.emit("message.mentioned", t.id, {
      messageId: mentioned.id,
      threadId: t.id,
      personId: input.personId,
      author: refOf(mentioned.author),
      inThread: t.kind === "thread",
    });
  return out(ctx, t.id);
}

export async function membersRemove(ctx: ChatCtx, input: { threadId: string; personId: string }) {
  const t = load(ctx, input.threadId, { govern: true });
  if (!input.personId.startsWith("usr_"))
    raise(ctx, "validation.bad_input", "That is not a person.", { personId: input.personId });
  if (!isMember(ctx.db, t.id, input.personId)) raise(ctx, "validation.not_found", "That person is not in this chat.");
  const asker = askerOf(ctx);
  if (input.personId !== asker) {
    const mine = (
      ctx.db.all(
        "SELECT role FROM chat_thread_member WHERE thread = ? AND principal = ? AND deleted_at IS NULL",
        t.id,
        asker,
      ) as Row[]
    )[0];
    const governs = t.kind === "channel" && t.channelId !== undefined && mayGovernChannel(ctx, t.channelId);
    if (String(mine?.["role"]) !== "owner" && !governs)
      raise(ctx, "permission.no_grant", "Only the owner removes other people.");
  }
  if (membersOf(ctx.db, t.id).filter((p) => p.startsWith("usr_")).length <= 1)
    raise(ctx, "validation.bad_input", "A chat keeps at least one person.");
  const channel = t.kind === "channel" && t.channelId !== undefined ? channelBy(ctx.db, t.channelId) : null;
  if (channel) await endManaging(ctx, channel, input.personId);
  // out of the chat, and out of what it gave them in every thread under it they can no longer read, in the person's queue (owned.ts leaveThreads): a grant still being written cannot land afterwards
  await leaveThreads(ctx, t.id, input.personId, () => {
    ctx.db.run(
      "UPDATE chat_thread_member SET deleted_at = ?, version = version + 1, updated_at = ? WHERE thread = ? AND principal = ? AND deleted_at IS NULL",
      ctx.now(),
      ctx.now(),
      t.id,
      input.personId,
    );
    noteLeft(ctx, t.id, input.personId);
    return true;
  });
  ctx.emit("channel.member_removed", input.personId, {
    personId: input.personId,
    by: asker,
    threadId: t.id,
    ...(t.channelId !== undefined ? { channelId: t.channelId } : {}),
  });
  return out(ctx, t.id);
}

// ---- read cursor ------------------------------------------------------------------------------------------------------------------------------------

export async function markRead(ctx: ChatCtx, input: { threadId: string; upto?: number; unread?: boolean }) {
  const t = load(ctx, input.threadId);
  if (input.upto !== undefined && (!Number.isInteger(input.upto) || input.upto < 0))
    raise(ctx, "validation.bad_input", "A sequence number is a whole number from 0.");
  if (input.upto !== undefined && input.unread === true)
    raise(ctx, "validation.bad_input", "Mark as Unread takes no sequence number.");
  ensureReadTable(ctx);
  const person = askerOf(ctx);
  const top = Number(
    (
      ctx.db.all(
        'SELECT MAX(threadSeq) AS top FROM chat_message WHERE "thread" = ? AND deleted_at IS NULL',
        t.id,
      ) as Row[]
    )[0]?.["top"] ?? 0,
  );
  const was = cursorOf(ctx, t.id, person);
  let seq: number;
  if (input.unread === true) {
    // Mark as Unread: the newest message someone else wrote counts as new again. A chat with nothing from anyone else has nothing to be new, so the cursor stays.
    const theirs = Number(
      (
        ctx.db.all(
          'SELECT MAX(threadSeq) AS s FROM chat_message WHERE "thread" = ? AND author <> ? AND deleted_at IS NULL',
          t.id,
          person,
        ) as Row[]
      )[0]?.["s"] ?? 0,
    );
    seq = theirs > 0 ? Math.min(was, theirs - 1) : was;
  } else {
    // The cursor only moves forward, and never past the newest message.
    seq = Math.max(was, Math.min(input.upto ?? top, top));
  }
  if (
    ctx.db.run("UPDATE chat_thread_read SET seq = ? WHERE thread = ? AND principal = ?", seq, t.id, person).changes ===
    0
  ) {
    ctx.db.run("INSERT INTO chat_thread_read (thread, principal, seq) VALUES (?, ?, ?)", t.id, person, seq);
  }
  return { unread: unreadOf(ctx, t.id, person) };
}

/** Mark unread from one message on: the person's read point goes to just before it. The point only moves back (a point already before it stays), never past the newest message. */
export async function markUnreadFrom(ctx: ChatCtx, input: { threadId: string; seq: number }) {
  const t = load(ctx, input.threadId);
  if (!Number.isInteger(input.seq) || input.seq < 1)
    raise(ctx, "validation.bad_input", "A sequence number is a whole number from 1.");
  ensureReadTable(ctx);
  const person = askerOf(ctx);
  const was = cursorOf(ctx, t.id, person);
  const seq = Math.min(was, input.seq - 1);
  if (
    ctx.db.run("UPDATE chat_thread_read SET seq = ? WHERE thread = ? AND principal = ?", seq, t.id, person).changes ===
    0
  ) {
    ctx.db.run("INSERT INTO chat_thread_read (thread, principal, seq) VALUES (?, ?, ?)", t.id, person, seq);
  }
  return { unread: unreadOf(ctx, t.id, person) };
}

/** Move a chat into a project. A plain chat only (a channel, a thread under a chat and the like keep the place they have); the person needs Manage on the chat (the pipeline checked it) and edit on the project. */
/**
 * A plain chat in a project is about that project: its scope says so (scopeType project, scopeId the project), which is what budgets and cost rows read to count it as the project's. A chat that already has another
 * scope (a task's, a goal's) keeps it, and an Ask pane keeps what it is about. Moving out clears only a scope this move set.
 */
function setProjectScope(ctx: ChatCtx, t: ThreadRec, projectId: string | null): void {
  if (t.kind !== "chat") return;
  if (projectId !== null && (t.scopeType === undefined || t.scopeType === "project"))
    ctx.db.run("UPDATE chat_thread SET scopeType = 'project', scopeId = ? WHERE id = ?", projectId, t.id);
  else if (projectId === null && t.scopeType === "project")
    ctx.db.run("UPDATE chat_thread SET scopeType = NULL, scopeId = NULL WHERE id = ?", t.id);
}

export async function move(ctx: ChatCtx, input: { threadId: string; projectId: string | null }) {
  const t = load(ctx, input.threadId);
  if (t.kind !== "chat" && t.kind !== "ask")
    raise(ctx, "validation.precondition_failed", "Only a chat moves into a project.");
  // Taking a chat out of its project needs nothing more than Manage on the chat; its record goes with it when it was the project's own.
  if (input.projectId === null) {
    if (t.projectId === undefined && t.recordId === undefined) return out(ctx, t.id);
    setProjectOf(ctx, t, null);
    setProjectScope(ctx, t, null);
    ctx.emit("thread.updated", t.id, { threadId: t.id, fields: ["projectId", "recordId"] });
    return out(ctx, t.id);
  }
  const { recordId } = await projectFor(ctx, input.projectId);
  if (t.recordId === recordId && t.projectId === input.projectId) {
    setProjectScope(ctx, t, input.projectId);
    return out(ctx, t.id);
  }
  setProjectOf(ctx, t, { projectId: input.projectId, recordId });
  setProjectScope(ctx, t, input.projectId);
  ctx.emit("thread.updated", t.id, { threadId: t.id, fields: ["projectId", "recordId"] });
  return out(ctx, t.id);
}

export const g24aHandlers = {
  "threads.get": get,
  "threads.open_state": openState,
  "chat.messages.private_typed": privateTyped,
  "threads.list": list,
  "threads.close": refuseClosedWords(close, (i) => i.result),
  "threads.reopen": reopen,
  "threads.update": refuseClosedWords(update),
  "threads.add_agent": addAgentTo,
  "threads.remove_agent": removeAgent,
  "threads.members.add": membersAdd,
  "threads.members.remove": membersRemove,
  "threads.set_folder": setFolder,
  "threads.set_plan_mode": setPlanMode,
  "threads.mark_read": markRead,
  "threads.mark_unread_from": markUnreadFrom,
  "threads.move": move,
  "threads.assign_project": linkProject,
  "threads.list_with_state": listWithState,
  "threads.given_to": givenTo,
  "threads.answers_at": answersAt,
};
