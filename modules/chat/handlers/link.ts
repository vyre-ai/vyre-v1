// A thread and its project (2.0 threads and data, slices T2 and T3).
//   projectFor      the project a caller may add things to: its record and the people on it, or a plain refusal
//   setProjectOf    the one place a thread's projectId is written after it exists (threads.move, the backfill)
// The project pointer is projectId. recordId is still written beside it where 1.0 wrote it, so the screens that read chats about a record keep working until they switch.
import { isHostService, isTrustedService } from "../../../lib/trust.ts";
import { addMember, askerOf, channelBy, ensure, membersOf, raise, threadBy } from "../projections.ts";
import type { ChatCtx, ThreadRec } from "../projections.ts";

export interface ProjectInfo {
  projectId: string;
  recordId: string;
  /** People on the project (not agents, not groups), by id. */
  people: string[];
}

type Authorizer = (
  action: { perm: string | null; level: string },
  resource: { type: string; id: string | null },
) => { effect?: string };

/** Does the door let the caller this level on this thing? The host's own check when the call has one, else the access module's answer as the person the call is for. Anything but a plain yes is a no. */
export async function doorAllows(
  ctx: ChatCtx,
  level: string,
  resource: { type: string; id: string },
): Promise<boolean> {
  const host = ctx as ChatCtx & { authorize?: Authorizer };
  if (typeof host.authorize === "function") return host.authorize({ perm: null, level }, resource).effect === "allow";
  if (!ctx.call) return false;
  const out = (await ctx.call("access.check", {
    principal: { kind: "person", id: askerOf(ctx) },
    action: { level },
    resource,
  })) as { decision?: { effect?: string } } | null | undefined;
  return out?.decision?.effect === "allow";
}

/**
 * A chat or channel goes only into a folder, or gets only a record, that the caller can see. A hidden one and one that is not there get the same words.
 * `inside`: one the door does not know yet is let through when another action made it a moment ago and calls this one (a new project, a new Journey).
 */
export function mustSeePlace(
  ctx: ChatCtx,
  place: { folderId?: string | null | undefined; recordId?: string | undefined },
  inside = false,
): void {
  if (ctx.authorize === undefined || isTrustedService(ctx.principal)) return;
  for (const [type, id] of [
    ["folder", place.folderId],
    ["record", place.recordId],
  ] as const) {
    if (id === undefined || id === null) continue;
    const said = ctx.authorize({ perm: null, level: "view" }, { type, id });
    if (said.effect === "allow" || (inside && (ctx.depth ?? 0) > 0 && !ctx.forwarded && said.reason === "not_found"))
      continue;
    raise(ctx, "validation.not_found", `That ${type} does not exist or you cannot see it.`, { id });
  }
}

/** The project, when it exists for the caller and the person may add to it (edit on the project). */
export async function projectFor(ctx: ChatCtx, projectId: string): Promise<ProjectInfo> {
  if (!projectId.startsWith("prj_")) raise(ctx, "validation.bad_input", "That is not a project.", { id: projectId });
  if (!ctx.call) raise(ctx, "internal.unavailable", "Projects are not available just now.");
  let project: { project?: { recordId?: string } } | null | undefined;
  try {
    project = (await ctx.call("projects.get", { projectId })) as { project?: { recordId?: string } };
  } catch {
    project = null;
  }
  const recordId = project?.project?.recordId;
  if (!recordId) raise(ctx, "validation.not_found", "That project does not exist or you cannot see it.");
  if (!(await doorAllows(ctx, "edit", { type: "project", id: projectId })))
    raise(ctx, "permission.role_lacks_permission", "You cannot add things to that project.");
  return { projectId, recordId, people: await peopleOf(ctx, projectId) };
}

/** The people on a project. An answer that cannot be had is an empty list: a caller that needs the list to refuse something says so itself. */
export async function peopleOf(ctx: ChatCtx, projectId: string): Promise<string[]> {
  if (!ctx.call) return [];
  try {
    const out = (await ctx.call("projects.members.list", { projectId })) as
      | { members?: Array<{ principal?: string; kind?: string }> }
      | null
      | undefined;
    return (out?.members ?? [])
      .filter((m) => m.kind === "person" && typeof m.principal === "string")
      .map((m) => m.principal as string);
  } catch {
    return [];
  }
}

/** Write the project of a thread, and its record beside it for the 1.0 readers. null takes it out. The caller has checked who may. */
export function setProjectOf(ctx: ChatCtx, t: ThreadRec, to: { projectId: string; recordId: string } | null): void {
  if (to === null) {
    // only a plain chat got its record from a move into a project; an Ask pane's record is what it is about
    // one that hangs under another chat and is with some people stays with them: the people of the chat above do not get it because it left the project
    ctx.db.run(
      "UPDATE chat_thread SET projectId = NULL, reach = CASE WHEN reach = 'people' AND parentThreadId IS NOT NULL THEN reach END, recordId = CASE WHEN kind = 'chat' THEN NULL ELSE recordId END, version = version + 1, updated_at = ? WHERE id = ?",
      ctx.now(),
      t.id,
    );
    return;
  }
  // a chat was private to its members before it moved, and moving it into a project does not open it to the project: it stays with those people (reach people) until a person says otherwise.
  // One open to a project that moves to another project is narrowed the same way (M-1): the new project's people do not inherit what the old project's had. A starter or a manager opens it again.
  ctx.db.run(
    "UPDATE chat_thread SET projectId = ?, recordId = ?, reach = CASE WHEN projectId IS NOT NULL AND projectId <> ? AND COALESCE(reach, 'project') = 'project' THEN 'people' ELSE COALESCE(reach, CASE WHEN kind IN ('chat', 'ask') THEN 'people' END) END, version = version + 1, updated_at = ? WHERE id = ?",
    to.projectId,
    to.recordId,
    to.projectId,
    ctx.now(),
    t.id,
  );
}

// ---- the backfill (slice T3) ---------------------------------------------------------------------------------------------------------------------------

/** The seven ways a 1.0 chat reached a project, in the order the first match wins (DESIGN-threads-data B.1). */
export type Pointer = 1 | 2 | 3 | 4 | 5 | 6 | 7;

export interface PointerLink {
  pointer: Pointer;
  projectId: string;
  /** 1: the project channel. Every thread of it, its main chat included. */
  channelId?: string;
  /** 2: the project's own record, on a chat moved into it. */
  recordId?: string;
  /** 4: the task of a Plan piece. */
  taskId?: string;
  /** 4 to 7: the thread itself, when the other module names it. */
  threadId?: string;
  /** Left out: the reach the chat had in 1.0 (see PRIVATE_BEFORE). */
  reach?: "project" | "people";
}
export interface LinkInput {
  links: PointerLink[];
  dryRun?: boolean;
  undo?: boolean;
}
export interface LinkConflict {
  threadId: string;
  kept: string;
  other: string;
  pointer: Pointer;
}
export interface LinkOut {
  linked: number;
  unchanged: number;
  conflicts: LinkConflict[];
  empty: number;
  dryRun: boolean;
}

// A chat moved into a project, an Ask pane and a filed chat were private to their members in 1.0 and a project grant never reached them, so they stay with those people (the closed choice). The project channel
// and a crew job (a helper thread) were open to the project; a task chat and a goal chat are kind chat, so private to their members like the rest (post.ts isPrivateRoot).
const PRIVATE_BEFORE: Record<Pointer, "project" | "people"> = {
  1: "project",
  2: "people",
  3: "people",
  4: "people",
  5: "people",
  6: "people",
  7: "project",
};

/**
 * Who could read a thread in 1.0 is decided at its root: a private chat or an Ask pane answered to its members, an invite-only channel to the people in it, and anything else to whoever holds the grants. A thread under
 * another (a reply chain, a crew job's thread under the chat that started it) is never wider than the one it hangs under, whatever the other module that named it says.
 */
export function reachFromRoot(ctx: Pick<ChatCtx, "db">, t: ThreadRec): "project" | "people" {
  let root = t;
  let narrowed = false;
  for (let i = 0; i < 8 && root.parentThreadId !== undefined; i++) {
    const up = threadBy(ctx.db, root.parentThreadId);
    if (!up) break;
    if (up.reach === "people") narrowed = true;
    root = up;
  }
  if (narrowed || root.kind === "chat" || root.kind === "ask") return "people";
  const channel = root.channelId === undefined ? null : channelBy(ctx.db, root.channelId);
  return channel?.visibility === "invite" ? "people" : "project";
}
/**
 * A thread under another that is with its people is seated with the people of its root, as a promoted chain is: in 1.0 everyone in the group chat or invite-only channel a crew job hangs under could read it, and a
 * thread that now answers to its members must name them all, or the others stop reading it. Anyone not in the root is taken out.
 */
export function seatRootPeople(ctx: Pick<ChatCtx, "db" | "now">, t: ThreadRec): void {
  let root = t;
  for (let i = 0; i < 8 && root.parentThreadId !== undefined; i++) {
    const up = threadBy(ctx.db, root.parentThreadId);
    if (!up) break;
    root = up;
  }
  if (root.id === t.id) return;
  const rootPeople = membersOf(ctx.db, root.id).filter((m) => m.startsWith("usr_"));
  for (const who of rootPeople) addMember(ctx, t.id, who);
  const stay = new Set(rootPeople);
  for (const who of membersOf(ctx.db, t.id).filter((m) => m.startsWith("usr_") && !stay.has(m)))
    ctx.db.run(
      "UPDATE chat_thread_member SET deleted_at = ?, version = version + 1, updated_at = ? WHERE thread = ? AND principal = ? AND deleted_at IS NULL",
      ctx.now(),
      ctx.now(),
      t.id,
      who,
    );
}
/**
 * A chat a person moved into a project (pointer 2) or filed under one (pointer 5) is about that project, as threads.move makes it now: its scope is the project, which is what budgets and cost rows read. Only a plain chat
 * with no scope of its own gets it: a task's or goal's chat keeps its scope, and an Ask pane keeps what it is about.
 */
const MOVED_BY_PERSON: ReadonlySet<Pointer> = new Set<Pointer>([2, 5]);
/**
 * Having the scope pulls the chat into the project's rules, repository, costs and what an outside agent may reach, so it is set only if the person who moved or filed the chat (its starter: only the owner of a private
 * chat could) still has edit on that project today. If that cannot be checked, or the person has gone or lost edit, the chat is mapped to the project without the scope. `asked` keeps one answer per person and project.
 */
async function wantsScope(
  ctx: ChatCtx,
  pointer: Pointer,
  t: ThreadRec,
  projectId: string,
  asked: Map<string, boolean>,
): Promise<boolean> {
  if (!MOVED_BY_PERSON.has(pointer) || t.kind !== "chat" || t.scopeType !== undefined) return false;
  const who = t.starter;
  if (who === undefined || !who.startsWith("usr_") || !ctx.call) return false;
  const key = `${who}|${projectId}`;
  let ok = asked.get(key);
  if (ok === undefined) {
    try {
      const r = (await ctx.call("access.check", {
        principal: { kind: "person", id: who },
        action: { level: "edit" },
        resource: { type: "project", id: projectId },
      })) as { decision?: { effect?: string } } | null | undefined;
      ok = r?.decision?.effect === "allow";
    } catch {
      ok = false;
    }
    asked.set(key, ok);
  }
  return ok;
}
const narrower = (a: "project" | "people", b: "project" | "people"): "project" | "people" =>
  a === "people" || b === "people" ? "people" : "project";

function threadsOf(ctx: ChatCtx, l: PointerLink): string[] {
  const ids = (sql: string, ...args: unknown[]): string[] =>
    (ctx.db.all(sql, ...args) as Array<Record<string, unknown>>).map((r) => String(r["id"]));
  switch (l.pointer) {
    case 1:
      return l.channelId === undefined
        ? []
        : ids("SELECT id FROM chat_thread WHERE channelId = ? AND deleted_at IS NULL", l.channelId);
    case 2:
      return l.recordId === undefined
        ? []
        : ids("SELECT id FROM chat_thread WHERE kind = 'chat' AND recordId = ? AND deleted_at IS NULL", l.recordId);
    case 3:
      return ids(
        "SELECT id FROM chat_thread WHERE scopeType = 'project' AND scopeId = ? AND deleted_at IS NULL",
        l.projectId,
      );
    case 4:
      // a Plan piece names its task, or its thread directly
      return l.taskId !== undefined
        ? ids("SELECT id FROM chat_thread WHERE scopeType = 'task' AND scopeId = ? AND deleted_at IS NULL", l.taskId)
        : l.threadId === undefined
          ? []
          : ids("SELECT id FROM chat_thread WHERE id = ? AND deleted_at IS NULL", l.threadId);
    default:
      return l.threadId === undefined
        ? []
        : ids("SELECT id FROM chat_thread WHERE id = ? AND deleted_at IS NULL", l.threadId);
  }
}

/**
 * Put threads under their project from what the other modules say (the host reads those and calls this). First match wins by pointer number. A thread that already has a different project keeps it and the clash is returned
 * and logged by id, never guessed. `undo` takes a project off the threads that still carry it. `dryRun` counts and writes nothing. System caller only.
 */
export async function linkProject(ctx: ChatCtx, input: LinkInput): Promise<LinkOut> {
  ensure(ctx.db);
  if (!isHostService(ctx.principal))
    raise(ctx, "permission.no_grant", "Only the Space itself puts old chats under their projects.");
  const dryRun = input.dryRun === true;
  const out: LinkOut = { linked: 0, unchanged: 0, conflicts: [], empty: 0, dryRun };
  const asked = new Map<string, boolean>();
  const want = new Map<string, Array<{ pointer: Pointer; projectId: string; reach: "project" | "people" }>>();
  for (const l of input.links) {
    const ids = threadsOf(ctx, l);
    if (ids.length === 0) out.empty++;
    for (const id of ids) {
      const list = want.get(id) ?? [];
      list.push({ pointer: l.pointer, projectId: l.projectId, reach: l.reach ?? PRIVATE_BEFORE[l.pointer] });
      want.set(id, list);
    }
  }
  for (const [threadId, cands] of want) {
    const t = threadBy(ctx.db, threadId);
    if (!t) continue;
    cands.sort((a, b) => a.pointer - b.pointer);
    // the pointer says what the other module knew; the root says who could read it in 1.0: the narrower of the two
    const best = { ...cands[0]!, reach: narrower(cands[0]!.reach, reachFromRoot(ctx, t)) };
    if (input.undo === true) {
      if (t.projectId !== best.projectId) {
        out.unchanged++;
        continue;
      }
      if (!dryRun) {
        ctx.db.run(
          "UPDATE chat_thread SET projectId = NULL, reach = CASE WHEN reach = 'people' AND parentThreadId IS NOT NULL THEN reach END, version = version + 1, updated_at = ? WHERE id = ?",
          ctx.now(),
          threadId,
        );
        if (
          MOVED_BY_PERSON.has(best.pointer) &&
          t.kind === "chat" &&
          t.scopeType === "project" &&
          t.scopeId === best.projectId
        )
          ctx.db.run("UPDATE chat_thread SET scopeType = NULL, scopeId = NULL WHERE id = ?", threadId);
      }
      out.linked++;
      continue;
    }
    for (const o of cands.slice(1))
      if (o.projectId !== best.projectId)
        out.conflicts.push({ threadId, kept: best.projectId, other: o.projectId, pointer: o.pointer });
    if (t.projectId !== undefined && t.projectId !== best.projectId) {
      out.conflicts.push({ threadId, kept: t.projectId, other: best.projectId, pointer: best.pointer });
      continue;
    }
    if (t.projectId === best.projectId && t.reach === best.reach) {
      // linked before the scope was set (an earlier run): the scope is still owed, and setting it is not a new link
      if (!dryRun && (await wantsScope(ctx, best.pointer, t, best.projectId, asked)))
        ctx.db.run("UPDATE chat_thread SET scopeType = 'project', scopeId = ? WHERE id = ?", best.projectId, threadId);
      out.unchanged++;
      continue;
    }
    if (!dryRun) {
      ctx.db.run(
        "UPDATE chat_thread SET projectId = ?, reach = ?, version = version + 1, updated_at = ? WHERE id = ?",
        best.projectId,
        best.reach,
        ctx.now(),
        threadId,
      );
      if (best.reach === "people" && t.parentThreadId !== undefined) seatRootPeople(ctx, t);
      if (await wantsScope(ctx, best.pointer, t, best.projectId, asked))
        ctx.db.run("UPDATE chat_thread SET scopeType = 'project', scopeId = ? WHERE id = ?", best.projectId, threadId);
    }
    out.linked++;
  }
  for (const c of out.conflicts)
    ctx.log.warn("thread has two projects", { threadId: c.threadId, kept: c.kept, other: c.other, pointer: c.pointer });
  return out;
}
