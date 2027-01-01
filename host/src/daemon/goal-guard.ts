// Who may not change a project can not change its goals (lead, 30 Dec 2026). The door asks this once for every call that would change something: does it name a goal of a project, its chat or a task of its plan?
// It looks at every id the call names, so no single handler can forget it. A person, and an agent for that person, need "manage" on the project; who may not even open the project is told it is not there.
// A helper of the goal who is on its project may post and add files in the goal's chat, nothing else.
// The goal's own agent at work in the goal's own chat for the goal's owner (its timed check-ins) is not held to the project. A helper can speak to it there too: then it may do what the helper may, and no more.
import type { CtxSeed } from "../invoke.ts";
import { isHostService } from "../../../lib/trust.ts";
import { TAKES_AWAY } from "../gateway/gives-access.ts";
import { type ProjectAbove, type Ref, refOf } from "./project-above.ts";

/** A person's own marks on a chat and their own way out of it: nothing of the goal changes. */
const OWN_MARKS: ReadonlySet<string> = new Set(["threads.mark_read", "threads.mark_unread_from", "threads.follow", "threads.leave", "threads.fold", "stars.toggle", "follows.toggle", "access.request"]);
const OWN_MARKS_IN = ["state.", "notifications.", "sync."];
/** Doing the step somebody was given is not changing the goal: seeing the project is enough for these presses on a step of the plan (tasks.act checks that the step is theirs). Never on a card the goal itself put up (budget, stuck, a question), and never to cancel or reopen a step. */
const DOING: ReadonlySet<string> = new Set(["start", "submit", "complete", "approve", "send_back", "reject"]);
/** Renaming, moving or removing one of these takes every folder below with it, goal folders too (the "Goals" folder they sit in). */
const TAKES_ALONG: ReadonlySet<string> = new Set(["files.folder.rename", "files.folder.move", "files.folder.delete", "files.folder.purge", "folders.rename", "folders.move", "folders.delete"]);
/** Who gets into a folder, or how it is looked after, is decided by these: they count for every goal folder below, however deep. Every "access." call does too. */
const GIVES: ReadonlySet<string> = new Set([...TAKES_ALONG, "files.share", "files.folder.settings", "files.agent_access.set"]);
/** Sets something up that acts later, when the helper words are no longer in front of whoever does it. */
const LATER = /^(automations|skills|scheduler|runbooks|kits|templates|connectors)\.|^agents\.(create|update|routine|instruction|role_line|restore_version|template|team|set_chief)|^hooks\.(set|allow)|^tasks\.(create|assign|delegate)$|^runs\.start$/;
/** Reaches people outside while counted a write (an event invites its guests, a journey mails later): after a helper has written, the owner is asked even where they allowed it before, and told why. */
const SENDS = /^(calendar\.(create|update)_event|journeys\.start)$/;
/** Bringing something back from the Trash puts it into the folder it was in, which the call does not name. */
const BRINGS_BACK: Readonly<Record<string, readonly [sql: string, table: string]>> = {
  "files.restore": ["SELECT folder_id AS v FROM files_file WHERE id = ?", "files_file"],
  "files.folder.restore": ["SELECT parent_id AS v FROM files_folder WHERE id = ?", "files_folder"],
};
/** More things than this named in one call are not looked through: the call is refused, never let by. */
const MANY = 2000;
/** A proposed change, a comment or a mark: a call names it by its own id only, and it belongs to the folder or file it hangs on. */
const HANGING = ["changeset", "file_comment", "mark", "redact_request"];
/** The kinds of thing that can be part of a goal. */
const PARTS: ReadonlySet<string> = new Set(["goal", "task", "thread", "message", "plan", "turn", "folder", "file", ...HANGING]);

export interface GoalGuardDeps {
  over: ProjectAbove;
  may(person: string, level: "view" | "manage", projectId: string): boolean;
  /** may this person see the folder? Of one they can not see, the handler says what it says of one that is not there */
  sees(person: string, folderId: string): boolean;
  /** an admin, and the owner can no longer act: then a goal with no project opens to them (canSee) */
  leftTo(person: string, owner: string): boolean;
}
export interface GoalGuard {
  /** null when the call may go on */
  /** `opens`: the door found that this call lets somebody in or opens something (the action's own Gate) */
  check(a: { cap: string; input: unknown; seed: CtxSeed; reads?: boolean; opens?: boolean }): "hidden" | "read_only" | null;
  /** `check` as the door asks it: a goal named by its own id is left to the handler, which says of a hidden one what it says of one that is not there. A chat, task, folder or file of a hidden goal is still refused here. */
  atDoor(a: { cap: string; input: unknown; seed: CtxSeed; reads?: boolean; opens?: boolean }): "hidden" | "read_only" | null;
  /** is this thing part of a goal of a project the asker may not open? For what lists and search show. */
  shut(id: string, seed: CtxSeed): boolean;
  /** Should a goal's own agent ask its person before this? True once somebody who may not change the project has written in the goal's chat: their words are in front of the agent at its next check-in.
   *  `grave`: the call removes, sends out or lets somebody in. What shares, or acts later, is known here by its name. */
  asksFirst(a: { cap: string; seed: CtxSeed; grave: boolean }): boolean;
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
  /** What a thing hangs on. A proposed change is filed under the topmost folder that waits for a yes, so also where its files were proposed and where they are now. */
  const hangsOn = (r: Ref): Ref[] => [
    ...above(r),
    ...(r.kind !== "changeset" ? [] : rows("files_changeset_file", "SELECT folder_id AS v FROM files_changeset_file WHERE changeset_id = ?1 UNION SELECT f.folder_id FROM files_changeset_file c JOIN files_file f ON f.id = c.file_id WHERE c.changeset_id = ?1", r.id)
      .flatMap((row) => refOf(row["v"]) ?? [])),
  ];
  /** The goal a named thing is part of: the goal itself, one of its chats, a task of its plan or one under such a task, its folder, or what hangs on one of those. */
  const goalsOf = (r: Ref, seen: Set<string>): string[] => {
    if (!PARTS.has(r.kind) || seen.has(r.id) || seen.size > MANY) return [];
    seen.add(r.id);
    const up = (kind?: string): string[] => hangsOn(r).filter((x) => kind === undefined || x.kind === kind).flatMap((x) => goalsOf(x, seen));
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
  /** the goals whose folders sit directly in this one (the "Goals" folder): what is put in it, or shared from it, is shared with every goal folder there */
  const goalsIn = (folderId: string): string[] => rows("goals_goal", "SELECT id FROM goals_goal WHERE folder_id IN (SELECT id FROM files_folder WHERE parent_id = ?)", folderId).map((row) => String(row["id"]));
  const goalsBelow = (folderId: unknown): string[] =>
    typeof folderId !== "string" ? [] : rows("goals_goal", "WITH RECURSIVE down(id) AS (SELECT ? UNION SELECT f.id FROM files_folder f JOIN down ON f.parent_id = down.id) SELECT id FROM goals_goal WHERE folder_id IN (SELECT id FROM down)", folderId).map((row) => String(row["id"]));
  const UP = "WITH RECURSIVE up(id, parent_id, name) AS (SELECT id, parent_id, name FROM files_folder WHERE id = ? UNION SELECT f.id, f.parent_id, f.name FROM files_folder f JOIN up ON f.id = up.parent_id)";
  /** The projects whose "Goals" folder this is, or is inside. Vyre writes each one down when it makes it, so another name or an empty folder inside changes nothing. An older one is known by the goal folders that sit in it, directly under the project's folder. */
  const goalsFolderProjects = (folderId: string): string[] =>
    [
      ...rows("goals_root", `${UP} SELECT project_id AS v FROM goals_root WHERE folder_id IN (SELECT id FROM up)`, folderId),
      ...rows("projects_project", `${UP} SELECT p.projectId AS v FROM up JOIN projects_project p ON p.folderId = up.parent_id WHERE up.id IN (SELECT parent_id FROM files_folder WHERE id IN (SELECT folder_id FROM goals_goal))`, folderId),
    ].map((row) => String(row["v"]));
  /** is this a "Goals" folder, or somewhere inside one? */
  const inGoals = (folderId: string): boolean =>
    goalsFolderProjects(folderId).length > 0 ||
    rows("files_folder", "WITH RECURSIVE up(id, parent_id, name) AS (SELECT id, parent_id, name FROM files_folder WHERE id = ? UNION SELECT f.id, f.parent_id, f.name FROM files_folder f JOIN up ON f.id = up.parent_id) SELECT 1 AS v FROM up WHERE name = 'Goals' LIMIT 1", folderId).length > 0;
  /** The thing itself, or for what hangs on something, that too. */
  const reach = (r: Ref): Ref[] => (HANGING.includes(r.kind) ? [r, ...hangsOn(r).flatMap(reach)] : [r]);
  /** The projects whose Goals folder one of these is in, or is a file in. The goal's own agent is at home in its own folder. */
  const goalsFoldersAt = (refs: readonly Ref[], own: string | undefined): string[] =>
    refs.flatMap((r) => (r.kind === "folder" ? [r.id] : r.kind === "file" ? (one("files_file", "SELECT folder_id AS v FROM files_file WHERE id = ?", r.id) ?? []) : []))
      .filter((id) => own === undefined || !goalsOf({ kind: "folder", id }, new Set()).includes(own))
      .flatMap(goalsFolderProjects);
  /** A step of the plan (or a task under one), not a card the goal put up itself. */
  const isStep = (taskId: unknown): boolean => typeof taskId === "string" && (one("goals_task", "SELECT role AS v FROM goals_task WHERE task_id = ?", taskId) ?? "plan") === "plan";

  /** the goal of the chat its own agent is at work in */
  const ownGoal = (seed: CtxSeed): string | undefined => {
    const goalId = seed.principal.kind === "agent" && seed.thread !== undefined ? goalOfChat(seed.thread) : undefined;
    return goalId !== undefined && one("goals_goal", "SELECT owner AS v FROM goals_goal WHERE id = ?", goalId) === seed.actingFor ? goalId : undefined;
  };

  /** Who has written in the goal's chats: a person, or whoever an agent was writing for. */
  const WRITERS = "SELECT DISTINCT CASE WHEN m.author LIKE 'usr!_%' ESCAPE '!' THEN m.author ELSE m.askedBy END AS v FROM chat_message m JOIN goals_thread t ON t.thread_id = m.thread WHERE t.goal_id = ?";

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

  /** A goal with no project is its owner's and their helpers' (canSee, modules/goals/projections.ts). Its tasks carry its title and finish line, so they are closed with it. A task the asker has a part in stays theirs. */
  const privateFrom = (goalId: string, person: string): boolean => {
    const owner = one("goals_goal", "SELECT owner AS v FROM goals_goal WHERE id = ?", goalId);
    if (owner === undefined || owner === person || projectOf(goalId) !== undefined) return false;
    const helpers = JSON.parse(one("goals_goal", "SELECT helpers AS v FROM goals_goal WHERE id = ?", goalId) ?? "[]") as Array<{ kind: string; id: string }>;
    return !helpers.some((h) => h.kind === "person" && h.id === person) && !d.leftTo(person, owner);
  };
  const PART = "SELECT COALESCE(m.assigned, '') || COALESCE(m.reviewer, '') || COALESCE(m.approver, '') || COALESCE(m.taken_by, '') || COALESCE(m.followers, '') || c.created_by AS v FROM tasks_meta m JOIN tasks_core c ON c.id = m.id WHERE m.id = ?";
  /** the task itself, or the chat where its work is done */
  const privateTask = (r: Ref, person: string, own: string | undefined): boolean => {
    const id = r.kind === "task" ? r.id : r.kind === "thread" ? one("chat_thread", "SELECT scopeId AS v FROM chat_thread WHERE id = ? AND scopeType = 'task'", r.id) : undefined;
    return id !== undefined && goalsOf({ kind: "task", id }, new Set()).some((g) => g !== own && privateFrom(g, person)) && !(one("tasks_meta", PART, id) ?? "").includes(person);
  };

  const guard: GoalGuard = {
    atDoor(a) {
      const verdict = guard.check(a);
      return verdict === "hidden" ? guard.check({ ...a, input: noGoalIds(a.input) }) : verdict;
    },
    projectOf,
    asksFirst({ cap, seed, grave }) {
      const goalId = ownGoal(seed);
      const project = goalId === undefined ? undefined : projectOf(goalId);
      if (goalId === undefined || project === undefined) return false;
      if (!(grave || TAKES_AWAY.has(cap) || GIVES.has(cap) || LATER.test(cap) || SENDS.test(cap) || cap.startsWith("access.") || cap === "threads.set_mode")) return false;
      return rows("chat_message", WRITERS, goalId).some(({ v }) => typeof v === "string" && v.startsWith("usr_") && v !== seed.actingFor && !d.may(v, "manage", project));
    },
    shut(id, seed) {
      const person = seed.actingFor ?? seed.principal.id;
      const r = refOf(id);
      if (isHostService(seed.principal) || !person.startsWith("usr_") || r === null) return false;
      const own = ownGoal(seed);
      const projects = [...goalsOf(r, new Set()).filter((g) => g !== own).map(projectOf), ...goalsFoldersAt(reach(r), own)];
      return privateTask(r, person, own) || projects.some((project) => project !== undefined && !d.may(person, "view", project));
    },
    check({ cap, input, seed, reads, opens }) {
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
      // a folder the asker can not see is answered by its handler, as one that is not there is: a no from here would tell that it is. Not for what is in the Trash.
      if (!BRINGS_BACK[cap] && !cap.endsWith(".purge")) for (const r of [...refs.values()]) if (r.kind === "folder" && !d.sees(person, r.id)) refs.delete(r.id);
      // somebody's access can be named by the grant, by the goal that gave it, or by the request that asked for it
      const by = (input ?? {}) as { grantId?: unknown; source?: unknown; requestId?: unknown };
      if (cap === "access.requests.approve" && typeof by.requestId === "string") walk(one("access_requests", "SELECT resource_id AS v FROM access_requests WHERE id = ?", by.requestId));
      if (!reads && typeof by.grantId === "string") walk(one("access_grants", "SELECT resourceId AS v FROM access_grants WHERE id = ?", by.grantId));
      if (!reads && typeof by.source === "string" && by.source.startsWith("goal:")) walk(by.source.slice("goal:".length));
      const seen = new Set<string>();
      const own = ownGoal(seed);
      const found = [...refs.values()].flatMap((r) => goalsOf(r, seen));
      if (seen.size > MANY) return "read_only";
      if ([...refs.values()].some((r) => (!reads || r.kind === "thread") && privateTask(r, person, own))) return "hidden";
      const named = (input ?? {}) as { taskId?: unknown; action?: unknown; folderId?: unknown };
      /** letting somebody in or out, sharing, giving away, renaming or removing: asked of the person also when the goal's own agent does it for them */
      const gives = opens === true || TAKES_AWAY.has(cap) || GIVES.has(cap) || cap.startsWith("access.");
      // a Goals folder and everything in it belongs to its project, also where no goal lies
      const helped = helpedPost(cap, input, person, refs.values());
      const reached = helped !== undefined ? [...refs.values()] : [...refs.values()].flatMap(reach);
      const back = BRINGS_BACK[cap];
      const into = reads || !back ? [] : [...refs.keys()].flatMap((id) => one(back[1], back[0], id) ?? []);
      if (!reads) {
        const folders = reached.filter((r) => r.kind === "folder").map((r) => r.id);
        found.push(...into.flatMap((id) => goalsOf({ kind: "folder", id }, seen)));
        for (const id of [...folders, ...into]) found.push(...(gives || inGoals(id) ? goalsBelow(id) : goalsIn(id)));
      }
      // the files a helper names in its post are its to add
      const at = [...(helped !== undefined ? reached.filter((r) => r.kind !== "file") : reached), ...into.map((id): Ref => ({ kind: "folder", id }))];
      const around = new Set(goalsFoldersAt(at, gives && !reads ? undefined : own));
      const doing = cap === "tasks.act" && typeof named.action === "string" && DOING.has(named.action) && isStep(named.taskId);
      // each with whether it is the chat a helper is only posting into
      for (const [project, posting] of [...found.filter((g) => gives || g !== own).map((g) => [projectOf(g), g === helped] as const), ...[...around].map((p) => [p, false] as const)]) {
        if (project === undefined) continue;
        if (!d.may(person, "view", project)) return "hidden";
        if (!reads && !doing && !posting && !d.may(person, "manage", project)) return "read_only";
      }
      return null;
    },
  };
  return guard;
}
