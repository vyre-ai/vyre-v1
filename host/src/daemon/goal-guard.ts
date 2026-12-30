// Who may not change a project can not change its goals (lead, 30 Dec 2026). The door asks this once for every call that would change something: does it name a goal of a project, its chat or a task of its plan?
// It looks at every id the call names, so no single handler can forget it. A person, and an agent for that person, need "manage" on the project; who may not even open the project is told it is not there.
// A helper of the goal who is on its project may post and add files in the goal's chat, nothing else.
// The goal's own agent at work in the goal's own chat for the goal's owner (its timed check-ins) is not held to the project. A helper can speak to it there too: then it may do what the helper may, and no more.
import type { CtxSeed } from "../invoke.ts";
import { isHostService } from "../../../lib/trust.ts";
import { type ProjectAbove, type Ref, refOf } from "./project-above.ts";

/** A person's own marks on a chat and their own way out of it: nothing of the goal changes. */
const OWN_MARKS: ReadonlySet<string> = new Set(["threads.mark_read", "threads.mark_unread_from", "threads.follow", "threads.leave", "threads.fold", "stars.toggle", "follows.toggle", "access.request"]);
const OWN_MARKS_IN = ["state.", "notifications.", "sync."];
/** Doing the step somebody was given is not changing the goal: seeing the project is enough for these presses on a step of the plan (tasks.act checks that the step is theirs). Never on a card the goal itself put up (budget, stuck, a question), and never to cancel or reopen a step. */
const DOING: ReadonlySet<string> = new Set(["start", "submit", "complete", "approve", "send_back", "reject"]);
/** Renaming, moving or removing one of these takes every folder below with it, goal folders too (the "Goals" folder they sit in). */
const TAKES_ALONG: ReadonlySet<string> = new Set(["files.folder.rename", "files.folder.move", "files.folder.delete", "files.folder.purge", "folders.rename", "folders.move", "folders.delete"]);
/** More things than this named in one call are not looked through: the call is refused, never let by. */
const MANY = 2000;
/** The kinds of thing that can be part of a goal. */
const PARTS: ReadonlySet<string> = new Set(["goal", "task", "thread", "message", "plan", "turn", "folder", "file"]);

export interface GoalGuardDeps {
  over: ProjectAbove;
  may(person: string, level: "view" | "manage", projectId: string): boolean;
}
export interface GoalGuard {
  /** null when the call may go on */
  check(a: { cap: string; input: unknown; seed: CtxSeed; reads?: boolean }): "hidden" | "read_only" | null;
  /** `check` as the door asks it: a goal named by its own id is left to the handler, which says of a hidden one what it says of one that is not there. A chat, task, folder or file of a hidden goal is still refused here. */
  atDoor(a: { cap: string; input: unknown; seed: CtxSeed; reads?: boolean }): "hidden" | "read_only" | null;
  /** is this thing part of a goal of a project the asker may not open? For what lists and search show. */
  shut(id: string, seed: CtxSeed): boolean;
  /** the project a goal is in */
  projectOf(goalId: string): string | undefined;
}

export function createGoalGuard(d: GoalGuardDeps): GoalGuard {
  const { rows, above } = d.over;
  const one = (table: string, sql: string, arg: string): string | undefined => {
    const v = rows(table, sql, arg)[0]?.["v"];
    return typeof v === "string" && v !== "" ? v : undefined;
  };
  const projectOf = (goalId: string): string | undefined => one("goals_goal", "SELECT project_id AS v FROM goals_goal WHERE id = ?", goalId);
  const goalOfChat = (threadId: string): string | undefined => one("goals_thread", "SELECT goal_id AS v FROM goals_thread WHERE thread_id = ?", threadId);
  /** The goal a named thing is part of: the goal itself, one of its chats, a task of its plan or one under such a task, its folder, or what hangs on one of those. */
  const goalsOf = (r: Ref, seen: Set<string>): string[] => {
    if (!PARTS.has(r.kind) || seen.has(r.id) || seen.size > MANY) return [];
    seen.add(r.id);
    const up = (kind?: string): string[] => above(r).filter((x) => kind === undefined || x.kind === kind).flatMap((x) => goalsOf(x, seen));
    if (r.kind === "goal") return [r.id];
    if (r.kind === "task") {
      const g = one("goals_task", "SELECT goal_id AS v FROM goals_task WHERE task_id = ?", r.id);
      if (g) return [g];
      const parent = one("tasks_meta", "SELECT parent_task AS v FROM tasks_meta WHERE id = ?", r.id);
      return parent ? goalsOf({ kind: "task", id: parent }, seen) : [];
    }
    if (r.kind === "folder") return [...rows("goals_goal", "SELECT id FROM goals_goal WHERE folder_id = ?", r.id).map((row) => String(row["id"])), ...up("folder")];
    if (r.kind === "file") return up("folder");
    if (r.kind === "thread") {
      const g = goalOfChat(r.id);
      if (g) return [g];
    }
    // a message, a plan or a thread under one of those
    return up();
  };
  const goalsBelow = (folderId: unknown): string[] =>
    typeof folderId !== "string" ? [] : rows("goals_goal", "WITH RECURSIVE down(id) AS (SELECT ? UNION SELECT f.id FROM files_folder f JOIN down ON f.parent_id = down.id) SELECT id FROM goals_goal WHERE folder_id IN (SELECT id FROM down)", folderId).map((row) => String(row["id"]));
  /** A step of the plan (or a task under one), not a card the goal put up itself. */
  const isStep = (taskId: unknown): boolean => typeof taskId === "string" && (one("goals_task", "SELECT role AS v FROM goals_task WHERE task_id = ?", taskId) ?? "plan") === "plan";

  /** the goal of the chat its own agent is at work in, while it works there for the goal's owner */
  const ownGoal = (seed: CtxSeed): string | undefined => {
    const goalId = seed.principal.kind === "agent" && seed.thread !== undefined ? goalOfChat(seed.thread) : undefined;
    return goalId !== undefined && one("goals_goal", "SELECT owner AS v FROM goals_goal WHERE id = ?", goalId) === seed.actingFor ? goalId : undefined;
  };

  /** What a post in a chat may carry and still be only a post. */
  const POSTED: ReadonlySet<string> = new Set(["thread", "message", "file"]);
  /** The goal whose chat this call only posts into (words and files), for a helper named on it who is on its project now (lead, 30 Dec 2026). */
  const helpedPost = (cap: string, input: unknown, person: string, refs: Iterable<Ref>): string | undefined => {
    const threadId = (input as { threadId?: unknown } | null | undefined)?.threadId;
    const goalId = cap === "chat.post" && typeof threadId === "string" ? goalOfChat(threadId) : undefined;
    if (goalId === undefined) return undefined;
    if ([...refs].some((r) => !POSTED.has(r.kind) && goalsOf(r, new Set()).includes(goalId))) return undefined;
    const helpers = JSON.parse(one("goals_goal", "SELECT helpers AS v FROM goals_goal WHERE id = ?", goalId) ?? "[]") as Array<{ kind: string; id: string }>;
    if (!helpers.some((h) => h.kind === "person" && h.id === person)) return undefined;
    return rows("projects_member", "SELECT projectId AS v FROM projects_member WHERE principal = ?", person).some((m) => m["v"] === projectOf(goalId)) ? goalId : undefined;
  };

  /** The same input with every goal id taken out. */
  const noGoalIds = (v: unknown): unknown => {
    if (typeof v === "string") return refOf(v)?.kind === "goal" ? undefined : v;
    if (Array.isArray(v)) return v.map(noGoalIds);
    if (v === null || typeof v !== "object") return v;
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, noGoalIds(x)]));
  };

  const guard: GoalGuard = {
    atDoor(a) {
      const verdict = guard.check(a);
      return verdict === "hidden" ? guard.check({ ...a, input: noGoalIds(a.input) }) : verdict;
    },
    projectOf,
    shut(id, seed) {
      const person = seed.actingFor ?? seed.principal.id;
      const r = refOf(id);
      if (isHostService(seed.principal) || !person.startsWith("usr_") || r === null) return false;
      const goals = goalsOf(r, new Set());
      const own = ownGoal(seed);
      return goals.some((goalId) => {
        const project = projectOf(goalId);
        return project !== undefined && goalId !== own && !d.may(person, "view", project);
      });
    },
    check({ cap, input, seed, reads }) {
      if (isHostService(seed.principal) || cap.startsWith("host.hook.") || OWN_MARKS.has(cap) || OWN_MARKS_IN.some((s) => cap.startsWith(s))) return null;
      // what a goal does for itself (its chat, its tasks, its wake-ups) was asked of the call that started it
      if ((seed.depth ?? 0) > 0 && seed.callerCap?.startsWith("goals.")) return null;
      const person = seed.actingFor ?? seed.principal.id;
      if (!person.startsWith("usr_")) return null;
      const refs = new Map<string, Ref>();
      const walk = (value: unknown): void => {
        if (typeof value === "string") {
          const r = refOf(value);
          if (r !== null) refs.set(r.id, r);
        } else if (Array.isArray(value)) value.forEach(walk);
        else if (value !== null && typeof value === "object") Object.values(value).forEach(walk);
      };
      // a read is turned away only for what it names itself; what it lists is filtered where the list is made (shut)
      if (reads) Object.values(input !== null && typeof input === "object" ? input : {}).forEach((v) => typeof v === "string" && walk(v));
      else walk(input);
      // somebody's access can be named by the grant, by the goal that gave it, or by the request that asked for it
      const by = (input ?? {}) as { grantId?: unknown; source?: unknown; requestId?: unknown };
      if (cap === "access.requests.approve" && typeof by.requestId === "string") walk(one("access_requests", "SELECT resource_id AS v FROM access_requests WHERE id = ?", by.requestId));
      if (!reads && typeof by.grantId === "string") walk(one("access_grants", "SELECT resourceId AS v FROM access_grants WHERE id = ?", by.grantId));
      if (!reads && typeof by.source === "string" && by.source.startsWith("goal:")) walk(by.source.slice("goal:".length));
      const seen = new Set<string>();
      const own = ownGoal(seed);
      const found = [...refs.values()].flatMap((r) => goalsOf(r, seen));
      if (seen.size > MANY) return "read_only";
      const named = (input ?? {}) as { taskId?: unknown; action?: unknown; folderId?: unknown };
      if (TAKES_ALONG.has(cap)) found.push(...goalsBelow(named.folderId));
      const doing = cap === "tasks.act" && typeof named.action === "string" && DOING.has(named.action) && isStep(named.taskId);
      const helped = helpedPost(cap, input, person, refs.values());
      for (const goalId of found) {
        const project = projectOf(goalId);
        if (project === undefined || goalId === own) continue;
        if (!d.may(person, "view", project)) return "hidden";
        if (!reads && !doing && goalId !== helped && !d.may(person, "manage", project)) return "read_only";
      }
      return null;
    },
  };
  return guard;
}
