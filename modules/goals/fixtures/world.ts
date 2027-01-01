// A goal's world in one process: a real SQLite database behind the host's table guard for the goals tables, and stand-ins for the modules a goal calls (chat, tasks, files, access, the Gate,
// records, memory). The stand-ins keep just enough state for the goal to read back what it did: tasks with states and parents, folders, shares, grants, posts.
import { scopedDb } from "../../../host/src/ctx/db.ts";
import { handlers } from "../impl.ts";
import { registry } from "../../../generated/registry.ts";
import { setGoalsHost } from "../host.ts";
import type { Reader } from "../host.ts";
import { onMessage } from "../handlers/drop.ts";
import { onAiResumed, onBudget, onChatErased, onDone, onTask, onTurn, onWaiting, sweep } from "../handlers/events.ts";
import { getGoal } from "../projections.ts";
import type { Db, GoalsCtx } from "../projections.ts";

const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
export const OWNER = "usr_owner",
  LEAD = "agt_lead",
  HELPER = "agt_helper",
  ALINA = "usr_alina",
  STRANGER = "usr_stranger";
/** Tue 3 Nov 2026, 10:00 in Karachi (05:00 UTC). */
export const T0 = Date.UTC(2026, 10, 3, 5, 0);
export const HOUR = 3_600_000,
  DAY = 24 * HOUR;

type Obj = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
export interface FakeTask {
  fileIds?: string[];
  id: string;
  kind: string;
  title: string;
  state: string;
  parentTaskId?: string;
  threadId?: string;
  key?: string;
  assigned?: Obj;
  workingNotes: Record<string, string>;
  createdBy: string;
  summary?: string;
  source?: Obj;
}
export interface Caller {
  id: string;
  kind?: "person" | "agent" | "service";
  actingFor?: string;
  origin?: string;
  depth?: number;
  /** the chat the call is made in */
  thread?: string;
  callerCap?: string;
  approvedBy?: string;
}
export const owner: Caller = { id: OWNER, kind: "person", origin: "user" };
export const lead: Caller = { id: LEAD, kind: "agent", actingFor: OWNER };
export const host: Caller = { id: "svc_host", kind: "service" };

const CLOSED: ReadonlySet<string> = new Set(["done", "canceled"]);
/** What the engine says at the end of a turn: the wake-up it was started for. Here the one that is out. */
export function wakeOut(db: Db): { goalWake?: string } {
  const w = db.all("SELECT id, attempt FROM goals_wake WHERE state = 'claimed' ORDER BY sent_at DESC LIMIT 1")[0] as Obj | undefined;
  return w ? { goalWake: `${String(w["id"])}:${String(w["attempt"])}` } : {};
}

export function world(
  o: {
    count?: number;
    failRead?: string;
    failMembers?: string;
    /** who is active in the company, read at each call; not given: not known */
    everyone?: () => string[];
    /** the host gave the goals module no way to read as a person */
    noHost?: boolean;
    fakes?: Record<string, (i: Obj, who: Caller) => unknown>;
  } = {},
) {
  const sqlite = new DatabaseSync(":memory:");
  const norm = (a: unknown): unknown => (a === undefined ? null : a);
  const raw: Db & { tx<T>(fn: () => T): T } = {
    all: (sql, ...args) => sqlite.prepare(sql).all(...(args.map(norm) as never[])),
    run: (sql, ...args) => ({ changes: Number(sqlite.prepare(sql).run(...(args.map(norm) as never[])).changes) }),
    tx: (fn) => {
      sqlite.exec("BEGIN");
      try {
        const out = fn();
        sqlite.exec("COMMIT");
        return out;
      } catch (e) {
        sqlite.exec("ROLLBACK");
        throw e;
      }
    },
  };
  const db = scopedDb("goals", raw, "0123456789abcdef0123456789abcdef") as Db;
  const state = {
    now: T0,
    /** things that belong to someone else: the caller may not use them (an id here is a private record, project or agent of another person) */
    theirs: new Set<string>(),
    seenOnly: new Set<string>(),
    /** the kind of a Vault item by id, as vault.item.get answers it; an id not here cannot be read */
    itemKinds: {} as Record<string, string>,
    count: o.count ?? 0,
    watch: { value: "Registrations: 212", changes: 3 } as { value?: string; changes: number; error?: string },
    failRead: o.failRead as string | undefined,
    tasks: new Map<string, FakeTask>(),
    folders: new Map<string, { name: string; parent?: string; key?: string }>([["fld_personal", { name: "Personal" }]]),
    files: [] as Array<{ folderId: string; name: string; text: string }>,
    shares: [] as Array<{ id: string; resource: Obj; subject: Obj; level: string; source: string }>,
    /** who a folder belongs to, when a test needs it */
    folderOwner: new Map<string, string>(),
    /** the chats an agent is at work in */
    running: [] as string[],
    grants: [] as Obj[],
    posts: [] as Array<{ threadId: string; body: string; blocks?: Obj[]; by: string }>,
    memory: [] as Obj[],
    events: [] as Array<{ name: string; payload: Obj; key?: string }>,
    /** what the engine counts for a project (the budget door's number); without one it cannot be read */
    projectSpent: {} as Record<string, number>,
    /** runs once while the engine is being asked */
    whileCounting: undefined as (() => void) | undefined,
    turn: { kind: "none", routine: false } as Obj,
    /** the chats that read a stranger's words */
    outside: new Set<string>(),
    /** the chat a chat was opened from */
    above: new Map<string, string>(),
    calls: [] as Array<{ cap: string; input: Obj; by: string }>,
    members: [] as Array<{ threadId: string; id: string }>,
  };
  let seq = 0;
  const next = (p: string): string => `${p}_${(++seq).toString(36).padStart(4, "0")}`;
  const keyed = new Map<string, unknown>();

  const fake: Record<string, (i: Obj, who: Caller) => unknown> = {
    // whose word the goal is: the engine keeps it
    "host.hook.call.engine.set_word": () => ({}),
    "host.hook.call.engine.touch_word": () => ({}),
    // the server answers for the calling agent's running turn; a test sets state.turn to the turn it wants (the engine's own tests prove the answer)
    "engine.turn.asked_by": () => state.turn,
    "engine.spend.used": (i) => {
      const micros = state.projectSpent[String(i.scope).slice("project:".length)];
      state.whileCounting?.();
      state.whileCounting = undefined;
      if (micros === undefined) throw new Error("not counted");
      return { micros };
    },
    "gate.text.outside": (i) => ({ outside: (i.ids as string[]).filter((id) => state.outside.has(id)) }),
    "vault.item.get": (i) => {
      const kind = state.itemKinds[String(i.itemId)];
      if (!kind) throw new Error("not found");
      return { item: { id: i.itemId, kind } };
    },
    "agents.get": (i) => ({ agent: { agentId: i.agentId, runtime: "inside" } }),
    "settings.get": () => ({ row: { value: "Asia/Karachi" } }),
    "chat.start": (i) => ({ thread: { threadId: `thr_${String(i.scopeId ?? next("x")).replace(/^gol_/, "g")}` } }),
    "chat.post": (i, who) => {
      state.posts.push({ threadId: i.threadId, body: i.body, blocks: i.blocks, by: who.id });
      return { message: { messageId: next("msg") } };
    },
    "threads.get": (i) => ({ thread: { threadId: i.threadId, ...(state.above.has(i.threadId) ? { parentThreadId: state.above.get(i.threadId) } : {}) } }),
    "threads.members.add": (i) => {
      if (o.failMembers) throw new Error(o.failMembers);
      state.members.push({ threadId: i.threadId, id: i.personId });
      return {};
    },
    "threads.add_agent": (i) => {
      state.members.push({ threadId: i.threadId, id: i.agentId });
      return {};
    },
    "tasks.create": (i, who) => {
      const t: FakeTask = {
        id: next("tsk"),
        kind: i.kind ?? "work",
        title: i.title,
        state: i.kind === "approve" ? "awaiting_approval" : "todo",
        workingNotes: { ...(i.notes ?? {}) },
        createdBy: who.id,
        summary: i.summary,
        ...(i.actions ? { actions: i.actions as Obj[] } : {}),
        ...(i.parentTaskId ? { parentTaskId: i.parentTaskId } : {}),
        assigned: i.assigned,
        ...(i.source ? { source: i.source as Obj } : {}),
      };
      state.tasks.set(t.id, t);
      return { task: t };
    },
    "tasks.plan": (i, who) => {
      // as the real one: nothing is planned under a closed task
      if (CLOSED.has(state.tasks.get(i.parentTaskId)?.state ?? "")) throw new Error("A plan goes under an open work task.");
      return { children: (i.children as Obj[]).map((c) => {
        const have = [...state.tasks.values()].find(
          (t) => t.parentTaskId === i.parentTaskId && t.workingNotes["plan.key"] === c.key,
        );
        if (have) return { key: c.key, taskId: have.id, shortKey: have.key, created: false };
        const t: FakeTask = {
          id: next("tsk"),
          kind: "work",
          title: c.title,
          state: "todo",
          parentTaskId: i.parentTaskId,
          key: `VY-${100 + seq}`,
          assigned: c.assigned,
          workingNotes: { ...(c.notes ?? {}), brief: c.brief, "plan.key": c.key },
          createdBy: who.id,
        };
        state.tasks.set(t.id, t);
        return { key: c.key, taskId: t.id, shortKey: t.key, created: true };
      }) };
    },
    "tasks.get": (i) => {
      const t = state.tasks.get(i.taskId);
      if (!t) throw Object.assign(new Error("no such task"), { error: { code: "validation.not_found" } });
      return { task: t };
    },
    "tasks.index": (i) => ({
      rows: [...state.tasks.values()]
        .filter((t) => t.parentTaskId === i.parentTaskId)
        .map((t) => ({ id: t.id, key: t.key, title: t.title, state: t.state, assigned: t.assigned, blocked: false })),
    }),
    "tasks.withdraw": (i) => {
      const t = state.tasks.get(i.taskId);
      if (t) t.state = "canceled";
      return { withdrawn: t ? 1 : 0 };
    },
    "tasks.transition": (i, who) => {
      const t = state.tasks.get(i.taskId);
      // as the real one: a closed task only goes back to To do, by who it is assigned to, who made it, or the server
      if (t && CLOSED.has(t.state)) {
        if (i.to !== "todo") throw new Error(`A ${t.state} task can only be reopened.`);
        const mine = [who.id, who.actingFor].some((id) => id !== undefined && (id === t.createdBy || id === (t.assigned as Obj | undefined)?.id));
        if (who.kind !== "service" && !mine) throw new Error("Only the person this step belongs to can do that.");
      }
      // as the tasks module does: a person who does not hold the task cannot close it
      else if (t && who.kind !== "agent" && who.kind !== "service" && (t.assigned as Obj | undefined)?.id !== who.id) throw new Error("only the one who holds this task can do that");
      if (t) t.state = i.to;
      return { task: t };
    },
    // as the real one: work is assigned, only a request is handed over
    "tasks.assign": (i) => {
      const t = state.tasks.get(i.taskId);
      if (!t) throw new Error("no such task");
      if (CLOSED.has(t.state)) throw new Error("Reopen the task before changing who is on it.");
      if (i.slot === "assigned") t.assigned = i.to;
      return { task: t };
    },
    "tasks.delegate": () => {
      throw new Error("Only a request is handed over. Use tasks.assign for work.");
    },
    "tasks.snooze": () => ({}),
    "tasks.update": (i) => {
      const t = state.tasks.get(i.taskId);
      if (t && i.title) t.title = i.title;
      return { task: t };
    },
    "files.tree": () => ({
      roots: [{ key: "personal", title: "Personal", kind: "folder", folderId: "fld_personal", count: 0 }],
    }),
    "files.list": (i) => ({
      files: [],
      folders: [...state.folders.entries()]
        .filter(([, f]) => f.parent === i.folder)
        .map(([folderId, f]) => ({ folderId, name: f.name })),
    }),
    // as Files does it: the same request again answers with the folder it made, and a name that is there already is refused
    "files.folder.create": (i) => {
      if (["", ".", ".."].includes(i.name.trim()) || /[/\\\u0000-\u001f]/.test(i.name)) throw Object.assign(new Error("That name cannot be used for a file or folder."), { code: "validation.bad_input" });
      const again = [...state.folders.entries()].find(([, f]) => f.key !== undefined && f.key === i.idempotencyKey && f.name === i.name && f.parent === i.parentId);
      if (again) return { folder: { folderId: again[0], name: i.name } };
      if ([...state.folders.values()].some((f) => f.parent === i.parentId && f.name === i.name))
        throw Object.assign(new Error("That name is already in this folder."), { code: "validation.duplicate" });
      const id = next("fld");
      state.folders.set(id, { name: i.name, parent: i.parentId, key: i.idempotencyKey });
      return { folder: { folderId: id, name: i.name } };
    },
    "files.folder.rename": (i) => {
      const f = state.folders.get(i.folderId);
      if (f) f.name = i.name;
      return { folder: { folderId: i.folderId, name: i.name } };
    },
    "files.get": (i) => ({ file: { fileId: i.fileId } }),
    "files.copy": (i) => {
      state.files.push({ folderId: i.toFolderId, name: `copy of ${i.fileId}`, text: "" });
      return { file: { fileId: next("fil") } };
    },
    "chat.message.get": (i) => ({
      message: {
        messageId: i.messageId,
        attachments: i.messageId === "msg_drop" ? ["fil_brief", "fil_list"] : [],
        ...(i.messageId === "msg_owner_start"
          ? { author: { kind: "person", id: OWNER }, createdAt: state.now - 60_000 }
          : i.messageId === "msg_owner_old"
            ? { author: { kind: "person", id: OWNER }, createdAt: state.now - 3_600_000 }
            : i.messageId === "msg_other"
              ? { author: { kind: "person", id: ALINA }, createdAt: state.now - 1000 }
              : {}),
      },
    }),
    "files.create": (i) => {
      state.files.push({ folderId: i.folderId, name: i.name, text: i.content?.text ?? "" });
      return { file: { fileId: next("fil") } };
    },
    "access.share": (i) => {
      if (
        !state.shares.some(
          (s) => s.resource.id === i.resource.id && s.subject.id === i.subject.id && s.source === i.source,
        )
      )
        state.shares.push({ id: next("grt"), resource: i.resource, subject: i.subject, level: i.level, source: i.source });
      return { grant: {} };
    },
    "access.unshare": (i) => {
      const before = state.shares.length;
      state.shares = state.shares.filter((s) => (i.grantId ? s.id !== i.grantId : !(s.resource.id === i.resource.id && s.source === i.source)));
      return { revoked: before - state.shares.length };
    },
    "access.grants.list": (i) => ({ grants: state.shares.filter((s) => s.resource.id === i.resource.id && (i.source === undefined || s.source === i.source)) }),
    "access.deciders": (i) => ({ people: state.folderOwner.has(i.resource.id) ? [state.folderOwner.get(i.resource.id)] : [] }),
    "access.principals.get": (i) => ({ principal: { name: `Name of ${i.principal.id}` } }),
    "engine.turns.running": () => ({ turns: state.running.map((threadId) => ({ threadId })) }),
    // as the real one reads it: a goal of somebody else is there only for who is on it
    "goals.get": (i, who) => {
      const g = getGoal(db, i.goalId);
      if (!g || state.theirs.has(g.id) || ![g.owner, ...g.helpers.map((h) => h.id)].includes(who.id)) throw Object.assign(new Error("That does not exist."), { code: "validation.not_found" });
      return { goal: g };
    },
    "tasks.list": (i) => ({ tasks: [...state.tasks.values()].filter((t) => (t.assigned as Obj | undefined)?.id === i.assignee.id) }),
    "gate.grants.goal": (i) => {
      state.grants.push(i);
      return { acts: (i.set ?? []).length, rows: 0 };
    },
    "automations.watches.list": (i) => ({
      watches: i.watchId === "wch_lab8" ? [{ watchId: "wch_lab8", ...state.watch }] : [],
    }),
    "records.counts": () => {
      if (state.failRead) throw new Error(state.failRead);
      return { count: state.count };
    },
    "memory.remember": (i) => {
      state.memory.push(i);
      return {};
    },
    "projects.get": () => ({ project: { folderId: "fld_project", recordId: "rec_project" } }),
  };

  Object.assign(fake, o.fakes ?? {});

  // the host's half: a source is read as a call of that person's own. Set for each call, since the seam is one per process and a test may hold two worlds
  const readAs = async (_ctx: unknown, who: Reader, cap: string, input: unknown): Promise<unknown> => {
    const i = (input ?? {}) as Obj;
    state.calls.push({ cap, input: i, by: who.agent ?? who.person });
    const f = fake[cap];
    if (!f) throw new Error(`no fake for ${cap}`);
    const k = typeof i["idempotencyKey"] === "string" ? `${cap}:${i["idempotencyKey"]}` : undefined;
    if (k && keyed.has(k)) return keyed.get(k);
    const out = f(i, {
      ...(who.agent ? { id: who.agent, kind: "agent", actingFor: who.person } : { id: who.person, kind: "person" }),
      origin: "engine",
      depth: 0,
    });
    if (k) keyed.set(k, out);
    return out;
  };
  // the real server refuses an event the running capability does not declare, so this one does too
  const declared = new Map(
    (registry.capabilities as unknown as Array<{ name: string; emits?: string[] }>).map((c) => [c.name, c.emits ?? []]),
  );
  function ctx(who: Caller, running?: string): GoalsCtx {
    setGoalsHost(o.noHost ? null : { readAs });
    return {
      space: "spc_test",
      principal: { kind: who.kind ?? "person", id: who.id },
      ...(who.actingFor ? { actingFor: who.actingFor } : {}),
      origin: who.origin ?? (who.kind === "service" ? "host" : "user"),
      depth: who.depth ?? 0,
      ...(who.callerCap ? { callerCap: who.callerCap } : {}),
      ...(who.thread ? { thread: who.thread } : {}),
      ...(who.approvedBy ? { approvedBy: who.approvedBy } : {}),
      trace: { traceId: "0123456789abcdef0123456789abcdef" },
      now: () => state.now,
      db,
      emit: (name, _subject, payload, opts) => {
        if (running && !declared.get(running)!.includes(name)) throw new Error(`${running} does not declare ${name}`);
        state.events.push({
          name,
          payload: payload as Obj,
          ...(opts?.idempotencyKey ? { key: opts.idempotencyKey } : {}),
        });
        return { id: next("evt") };
      },
      call: async (cap, input, _opts) => {
        const i = (input ?? {}) as Obj;
        state.calls.push({ cap, input: i, by: who.id });
        const f = fake[cap];
        if (!f) throw new Error(`no fake for ${cap}`);
        // a create with a key answers the first result again, as the kernel does
        const k = typeof i["idempotencyKey"] === "string" ? `${cap}:${i["idempotencyKey"]}` : undefined;
        if (k && keyed.has(k)) return keyed.get(k);
        const out = f(i, { ...who, depth: (who.depth ?? 0) + 1 });
        if (k) keyed.set(k, out);
        return out;
      },
      // may each person change it: here the people run the projects they are given, unless a test says one is only seen (state.seenOnly) or is someone else's
      ...(o.everyone ? { everyone: o.everyone } : {}),
      mayAll: (_people: string[], _action: unknown, resource: { id: string | null }) => !state.theirs.has(resource.id ?? "") && !state.seenOnly.has(resource.id ?? ""),
      // answers like the product: the Space's admin may manage; a member may view and use what the Space holds but manage nothing; a thing that belongs to someone else (state.theirs) is not the caller's to use
      authorize: (action, resource) => ({
        effect: state.theirs.has(resource.id ?? "")
          ? "deny"
          : action.level === "manage" || action.perm === "policy.manage"
            ? who.id === "usr_admin"
              ? "allow"
              : "deny"
            : "allow",
      }),
    };
  }
  const call = async (cap: string, input: Obj, who: Caller = owner): Promise<any> =>
    (handlers as unknown as Record<string, (c: GoalsCtx, i: Obj) => Promise<unknown>>)[cap]!(ctx(who, cap), input); // eslint-disable-line @typescript-eslint/no-explicit-any
  const ev = (name: string, payload: Obj) => ({ name, payload });
  return {
    state,
    /** the stand-ins by name: a test swaps one to make a call fail for a while */
    fake,
    db,
    ctx,
    call,
    sweep: () => sweep(ctx(host)),
    task: (name: string, taskId: string, extra: Obj = {}) => onTask(ctx(host), ev(name, { taskId, ...extra })),
    /** a turn of the lead ended. As the engine says it, the end names the wake-up the turn was started for: the one that is out, unless a test names another */
    turn: (name: string, payload: Obj) => onTurn(ctx(host), ev(name, { ...wakeOut(db), ...payload })),
    budget: (name: string, payload: Obj) => onBudget(ctx(host), ev(name, payload)),
    done: (payload: Obj) => onDone(ctx(host), ev("goal.ended", payload)),
    aiResumed: () => onAiResumed(ctx(host)),
    waiting: (payload: Obj) => onWaiting(ctx(host), ev("turn.waiting", payload)),
    chatErased: (threadId: string) => onChatErased(ctx(host), ev("thread.erased", { threadId })),
    message: (payload: Obj) => onMessage(ctx(host), ev("message.received", payload)),
    woken: () => state.events.filter((e) => e.name === "goal.woken"),
    named: (name: string) => state.events.filter((e) => e.name === name),
    tick: (ms: number) => {
      state.now += ms;
    },
    at: (ms: number) => {
      state.now = ms;
    },
  };
}
export type World = ReturnType<typeof world>;

/** "300 registrations for Lab 8", counted from a records type the connection syncs into. */
export function labGoal(over: Obj = {}): Obj {
  return {
    title: "300 registrations for Lab 8",
    outcome: "A full Lab 8",
    finish: {
      kind: "number",
      line: "Luma registrations for Lab 8 reach 300 by Friday",
      target: 300,
      unit: "registrations",
      source: { kind: "records", type: "registration", label: "Luma, Lab 8 registrations" },
    },
    deadline: T0 + 4 * DAY,
    leadAgentId: LEAD,
    helpers: [
      { kind: "person", id: ALINA },
      { kind: "agent", id: HELPER },
    ],
    budget: { spendMicros: 10_000_000, turns: 20 },
    permissions: [{ act: "send", target: "mail.send", label: "Send email from the Lab template" }],
    idempotencyKey: "k1",
    ...over,
  };
}
export const step = (key: string, title: string): Obj => ({
  key,
  title,
  why: `${title} worked for Lab 7`,
  impact: "+40",
  assigned: { kind: "agent", id: LEAD },
});
