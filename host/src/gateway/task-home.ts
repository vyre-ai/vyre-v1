// Where a task lives for access: in the project on the record it is filed under, else under that record. A project is open to who may see its record and to the people with a role in it, so who is in a project has one
// answer, and its tasks follow it. The chat of a task lives under the task, so it answers as the task does. Nothing is granted on the record and nothing is copied: a role that ends closes the tasks in the same moment.
// A task under another task with no record of its own lives where that one does, a run lives under what it is about (a chat too), and the chat of a run under the run: each closes with the project it belongs to.
// A private agent's task does not go along when a task above it is filed: it is put into a project by itself, and a person decides that (task-opens.ts).
// A task filed nowhere that is given to an agent lives under that agent, so who may see it is who may see the agent: a private agent's tasks are closed with it, and those of an agent everybody may use are open to all.
// A task filed nowhere that was made from a chat, or by a run that was started from one, lives under that chat: who the chat lets in sees it (kernel closedChatAt). A private agent's task stays with the agent.
// A task an automation's run made lives under that run, and the run under its automation, so who may not see the automation does not find what it did. A run that stayed private when its automation was given to the Space keeps its tasks with it.
// The card of a request for access is its holder's alone, under nothing: it names the thing somebody asked for, and that person may not be able to see it. Given to another person, it is theirs.
// So is every request for a yes (a held act, something to remember): under nothing, also when it is filed. It shows what the act would send, so it is read by who is in its slots and by the person and the agent it is for, each by a grant on it (task-named.ts). Owners and admins read it only when they are the ones asked.
// A task somebody made that is filed nowhere and has no agent or chat to live under is for the people on it (task-alone.ts).
// A task taken out of its record stays where it was until it is filed somewhere else, so taking a link off never opens a closed project's task to the Space.
import type { ResourceRow } from "../../../kernel/src/authorize/index.ts";
import { decodePayload } from "../../../lib/decode-payload.ts";
import type { EventEnvelope } from "../../../packages/contracts/src/envelope.ts";
import type { HostDb } from "../daemon/sqlite.ts";
import { pointer } from "../routes/resource.ts";
import type { Asking, Named } from "./task-named.ts";
import { aloneHome, madeOwnOf } from "./task-alone.ts";

type Find = (id: string) => ResourceRow | undefined;

/** What the tables say about tasks, records and projects. */
export interface TaskPlaces {
  /** the record a task is filed under now */
  recordOf(taskId: string): string | null;
  /** the project on a record */
  projectOn(recordId: string): string | null;
  /** the tasks filed under a record */
  tasksOn(recordId: string): string[];
  /** the task this one is under */
  parentOf(taskId: string): string | null;
  /** the agent a task is given to, or null when somebody else has it */
  agentOf(taskId: string): string | null;
  /** the chat a task is worked on in, or null when it has none of its own */
  workerThreadOf?(taskId: string): string | null;
  /** the chat or run a task was made from */
  madeFrom(taskId: string): { type: "thread" | "run"; id: string } | null;
  /** the person who holds this card of a request for access, or null when the task is no such card */
  askedOf?(taskId: string): string | null;
  /** the person who gave the job this task says the words of (made for a job or helper, or made by an agent inside one), or null */
  jobOf?(taskId: string): string | null;
  /** who a request for a yes is from, or null when the task is no such request */
  askingOf?(taskId: string): Asking | null;
  /** every agent a task was ever given to, for the look at a start: a task from before it lived under its agent has nothing else that says a private agent had it */
  hadBy?(taskId: string): readonly string[];
  /** may everybody in the Space use this agent now? */
  openAgent(agentId: string): boolean;
  /** the people, groups, roles and agents in the slots of a task */
  namedOn(taskId: string): Named[];
  /** the tasks right under a task */
  childrenOf(taskId: string): string[];
  /** what a run is about, the chat it was started for (never the chat it opens for itself), and the run that started it */
  runOf(runId: string): { about: { type: string; id: string } | null; chat: string | null; parentRun: string | null } | null;
  /** the runs about a record */
  runsOn(recordId: string): string[];
  /** the task or run a chat is the chat of (never an Ask pane about a task: that is its starter's alone) */
  ownerOfChat(threadId: string): string | null;
  /** the chats of a task or a run */
  chatsOf(ownerId: string): string[];
  /** set when the task is somebody's own if it is filed nowhere: a person made it (the maker), or it is a goal's card (no maker when the server made it) */
  madeOwn?(taskId: string): { maker: string | null } | null;
}

const DEEP = 64;

/** The id that what is filed under this record lives under, or null when neither is a known resource. The project counts only while it hangs under this very record: elsewhere it could be open to people the record is closed to. */
function recordHome(places: TaskPlaces, find: Find, recordId: string | null): string | null {
  if (recordId === null) return null;
  const project = places.projectOn(recordId);
  if (project !== null && find(project)?.parent_id === recordId) return project;
  return find(recordId) === undefined ? null : recordId;
}

/**
 * The agent a task that is filed nowhere lives under: its own, else that of a task above it. One that is not open to everybody goes first, also the one the task was under until now: what was written while a private agent had
 * the task does not open because an agent of the team, or a person, takes it over. Null when no agent has a part in it.
 */
function agentHome(places: TaskPlaces, find: Find, taskId: string): string | null {
  const agents: string[] = [];
  const add = (id: string | null | undefined): void => {
    if (typeof id === "string" && find(id)?.type === "agent") agents.push(id);
  };
  const seen = new Set<string>();
  for (let at: string | null = taskId; at !== null && !seen.has(at) && seen.size < DEEP; at = places.parentOf(at)) {
    seen.add(at);
    add(places.agentOf(at));
    // the agent it lies under now keeps it only when it is private: one shared with everybody holds it only while it has it
    const under = find(at)?.parent_id;
    if (typeof under === "string" && !places.openAgent(under)) add(under);
    for (const id of places.hadBy?.(at) ?? []) if (!places.openAgent(id)) add(id);
  }
  const shut = agents.find((id) => !places.openAgent(id));
  return shut ?? sourceHome(places, find, taskId) ?? agents[0] ?? null;
}

/** The chat a task came from, or the home of the run it came from; a task with neither follows the nearest task above it that has one. Null when it came from none, or when that is under the task itself. */
function sourceHome(places: TaskPlaces, find: Find, taskId: string): string | null {
  const seen = new Set<string>();
  for (let at: string | null = taskId; at !== null && !seen.has(at) && seen.size < DEEP; at = places.parentOf(at)) {
    seen.add(at);
    const from = places.madeFrom(at);
    if (from === null) continue;
    let home = from.type === "run" ? runHome(places, find, from.id) : from.id;
    // the run itself, not its automation: that may be given to the Space later, and what failed before stays with its owner
    if (from.type === "run" && ofAutomation(find, home)) home = from.id;
    // a run about a task: what it makes goes where that task lives, and is not shared with it
    if (home !== null && find(home)?.type === "task") home = find(home)!.parent_id;
    const type = home === null ? undefined : find(home)?.type;
    if ((type === "thread" || type === "run" || type === "project" || type === "record") && !under(find, home!, taskId)) return home;
  }
  return null;
}

/** The id a task lives under: by its own record, else where the task above it lives, else the agent it is given to. Never that task itself (what is shared of one task is not shared of the other), and never back to the Space. */
export function taskHome(places: TaskPlaces, find: Find, taskId: string): string | null {
  const seen = new Set<string>();
  const here = find(find(taskId)?.parent_id ?? "");
  // closed with a private agent: only its own record takes it out, never that of a task above it, which somebody else may have filed
  const alone = here?.type === "agent" && !places.openAgent(here.id);
  for (let at: string | null = taskId; at !== null && !seen.has(at) && seen.size < DEEP; at = alone ? null : places.parentOf(at)) {
    seen.add(at);
    const home = recordHome(places, find, places.recordOf(at));
    if (home !== null) return home;
    // the task above was taken out of its record and stayed where it was: so does what is under it
    const above = at === taskId ? null : (find(at)?.parent_id ?? null);
    const type = above === null ? undefined : find(above)?.type;
    if (type === "project" || type === "record") return above;
  }
  return here?.type === "project" || here?.type === "record" ? null : agentHome(places, find, taskId);
}

/** Is this resource the run, or anywhere under it? A run never moves under something that hangs under the run itself. */
function under(find: Find, id: string, runId: string): boolean {
  let at: string | null = id;
  for (let n = 0; at !== null && n < DEEP; n++) {
    if (at === runId) return true;
    at = find(at)?.parent_id ?? null;
  }
  return at !== null;
}

/** Is this the home of an automation's run: the automation, or the run that started this one? */
const ofAutomation = (find: Find, home: string | null): boolean => {
  const type = home === null ? undefined : find(home)?.type;
  return type === "automation" || type === "run";
};

/** The id a run lives under: the task, project or automation it is about, or the home of the record it is about, else the chat it was started for; a run with nothing named follows the run that started it. */
export function runHome(places: TaskPlaces, find: Find, runId: string): string | null {
  const seen = new Set<string>();
  for (let at: string | null = runId; at !== null && !seen.has(at) && seen.size < DEEP; ) {
    seen.add(at);
    const run = places.runOf(at);
    if (run?.about) {
      const { type, id } = run.about;
      if (type === "record") return recordHome(places, find, id);
      // what an automation's run starts goes with that run, also when the run leaves the automation
      if (type === "automation" && at !== runId && find(at)?.type === "run" && !under(find, at, runId)) return at;
      if (type === "automation" && find(id)?.type === type) return id;
      return (type === "task" || type === "project") && find(id)?.type === type ? id : null;
    }
    // an agent that watches a channel wakes for a message in it: who cannot open that chat does not see that it woke
    if (run?.chat && find(run.chat)?.type === "thread" && !under(find, run.chat, runId)) return run.chat;
    at = run?.parentRun ?? null;
  }
  return null;
}

/** The row that moves a known task, a run, or the chat of one, to its home, or null when it is there already or has none. */
export function taskMove(places: TaskPlaces, find: Find, id: string): ResourceRow | null {
  const cur = find(id);
  let home: string | null = null;
  // the card of a request for access is its holder's; the task of a job is its giver's, as the job's own chat is
  const asked = cur?.type === "task" ? (places.askedOf?.(id) ?? places.jobOf?.(id) ?? null) : null;
  if (cur && asked !== null)
    return cur.parent_id === null && cur.owner_id === asked ? null : { ...cur, parent_id: null, owner_id: asked };
  // nobody owns a request for a yes: the server made it in the name of the Space's owner, and it is read by grants alone
  if (cur?.type === "task" && places.askingOf?.(id))
    return cur.parent_id === null && cur.owner_id === null ? null : { ...cur, parent_id: null, owner_id: null };
  if (cur?.type === "task") {
    home = taskHome(places, find, id);
    // one made before this rule lies under the Space: it closes at the next start or change. One taken out of its record stays where it was
    const under = cur.parent_id === null ? null : find(cur.parent_id)?.type;
    const shared = under === "agent" && places.openAgent(cur.parent_id!);
    const alone = home === null && (under === null || under === "space" || under === "task" || shared) ? aloneHome(places, find, id) : null;
    if (alone) return alone.parent === cur.parent_id && alone.owner === cur.owner_id && (alone.parent !== null || cur.own_people === true) ? null : { ...cur, parent_id: alone.parent, owner_id: alone.owner, ...(alone.parent === null ? { own_people: true } : {}) };
  }
  // a run with no parent is in its owner's private place, and stays there
  else if (cur?.type === "run") home = cur.parent_id === null ? null : runHome(places, find, id);
  else if (cur?.type === "thread") {
    const owner = places.ownerOfChat(id);
    home = owner !== null && find(owner) ? owner : null;
  }
  return !cur || home === null || home === cur.parent_id ? null : { ...cur, parent_id: home };
}

/** The tasks and runs these events may have moved: filed under another record or task, given to somebody else, or older than the project that is now on their record. What is under a task comes with it. */
export function tasksToPlace(places: TaskPlaces, events: readonly Pick<EventEnvelope, "type" | "payload">[]): string[] {
  const ids = new Set<string>();
  const runs: string[] = [];
  for (const e of events) {
    const at = (path: string): unknown => pointer(e.payload, path);
    if (e.type === "project.created") {
      const record = String(at("/recordId"));
      for (const id of places.tasksOn(record)) ids.add(id);
      runs.push(...places.runsOn(record));
    }
    const fields = at("/fields");
    if (
      (e.type === "task.link_changed" && at("/linkKind") === "record") ||
      (e.type === "task.assigned" && at("/slot") === "assigned") ||
      (e.type === "task.updated" &&
        Array.isArray(fields) &&
        (fields.includes("recordId") || fields.includes("parentTaskId")))
    )
      ids.add(String(at("/taskId")));
  }
  // a set hands out what is added while it is walked, so this reaches every level, each task once
  for (const id of ids) for (const child of places.childrenOf(id)) ids.add(child);
  return [...ids, ...runs];
}

const OWNED_CHAT = "((kind = 'thread' AND scopeType = 'task') OR kind = 'run') AND scopeId IS NOT NULL AND deleted_at IS NULL";
const GIVEN_TO_AGENT = "json_extract(assigned, '$.kind') = 'agent'";
const FROM_CHAT = "source_kind IN ('chat', 'run') AND source_id IS NOT NULL";
const ASKS_ACCESS = "source_kind = 'manual' AND source_id LIKE 'arq~_%' ESCAPE '~' AND json_extract(assigned, '$.kind') = 'person'";
/** a held act (modules/gate), or something an agent or a person wants remembered for more people (modules/memory) */
const ASKS_YES = "(source_kind = 'gate' OR (source_kind = 'manual' AND source_id LIKE 'prm~_%' ESCAPE '~')) AND source_id IS NOT NULL";
const RUN_ABOUT = "json_extract(subject, '$.type')";
/** working notes of a task, read as `m` */
const JOB_GIVER = `json_extract(m.working_notes, '$."job.giver"')`;
const A_JOB = `json_extract(m.working_notes, '$."worker.kind"') IN ('helper', 'crew')`;

/** The answers, read from the tables. A table that is not there yet (a module that never ran here) holds nothing. */
export function taskPlacesOf(db: Pick<HostDb, "all">, openAgent: (agentId: string) => boolean): TaskPlaces {
  const has = (table: string): boolean =>
    db.all("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", table).length > 0;
  return {
    openAgent,
    agentOf(taskId) {
      if (!has("tasks_meta")) return null;
      const r = db.all(`SELECT json_extract(assigned, '$.id') AS agent FROM tasks_meta WHERE id = ? AND ${GIVEN_TO_AGENT}`, taskId)[0] as
        | { agent?: string | null }
        | undefined;
      return r?.agent ?? null;
    },
    namedOn(taskId) {
      if (!has("tasks_meta")) return [];
      const r = db.all("SELECT assigned, reviewer, approver FROM tasks_meta WHERE id = ?", taskId)[0] as Record<string, string | null> | undefined;
      return Object.entries(r ?? {}).flatMap(([slot, v]) => {
        const n = v === null ? null : (JSON.parse(v) as Named | null);
        return n === null ? [] : [{ ...n, slot }];
      });
    },
    workerThreadOf(taskId) {
      if (!has("tasks_core")) return null;
      return (db.all("SELECT worker_thread AS thread FROM tasks_core WHERE id = ?", taskId)[0] as { thread?: string | null } | undefined)?.thread ?? null;
    },
    askedOf(taskId) {
      if (!has("tasks_meta")) return null;
      const r = db.all(`SELECT json_extract(assigned, '$.id') AS person FROM tasks_meta WHERE id = ? AND ${ASKS_ACCESS}`, taskId)[0] as
        | { person?: string | null }
        | undefined;
      return r?.person ?? null;
    },
    jobOf(taskId) {
      if (!has("tasks_meta") || !has("tasks_core")) return null;
      const person = (v: unknown): string | null => (typeof v === "string" && v.startsWith("usr_") ? v : null);
      const t = db.all(
        `SELECT ${JOB_GIVER} AS giver, ${A_JOB} AS job, m.source_kind AS kind, m.source_id AS source, c.title AS title, c.worker_thread AS worker, c.created_by AS by
          FROM tasks_meta m JOIN tasks_core c ON c.id = m.id WHERE m.id = ?`,
        taskId,
      )[0] as { giver: string | null; job: number | null; kind: string | null; source: string | null; title: string; worker: string | null; by: string | null } | undefined;
      if (t === undefined) return null;
      if (person(t.giver) !== null) return t.giver;
      if (!has("chat_thread") || t.kind !== "chat") return null;
      const chat = (id: string | null) =>
        db.all("SELECT kind, starter, parentThreadId, title FROM chat_thread WHERE id = ?", id)[0] as
          | { kind: string; starter: string | null; parentThreadId: string | null; title: string | null }
          | undefined;
      // made by an agent inside a job's chat: it can say anything the job read
      const from = chat(t.source);
      if (from?.kind === "helper" && t.by?.startsWith("agt_")) return person(from.starter);
      // made for a job before the task said whose it is: its worker is a job of that chat and carries the same title
      const work = t.job ? chat(t.worker) : undefined;
      return work?.kind === "helper" && work.parentThreadId === t.source && work.title === t.title ? person(work.starter) : null;
    },
    askingOf(taskId) {
      if (!has("tasks_meta")) return null;
      const r = db.all(`SELECT source_kind AS kind, source_id AS id FROM tasks_meta WHERE id = ? AND ${ASKS_YES}`, taskId)[0] as
        | { kind: string; id: string }
        | undefined;
      if (r === undefined) return null;
      if (r.kind === "gate") {
        const h = !has("gate_holds")
          ? undefined
          : (db.all("SELECT principal_id AS by, acting_for AS person, json_extract(asked_by, '$.id') AS asker FROM gate_holds WHERE id = ?", r.id)[0] as
              | { by: string; person: string | null; asker: string | null }
              | undefined);
        return { from: [h?.by, h?.asker].filter((x) => typeof x === "string"), person: h?.person ?? null };
      }
      const p = !has("memory_promotions")
        ? undefined
        : (db.all("SELECT requested_by AS by FROM memory_promotions WHERE id = ?", r.id)[0] as { by: string } | undefined);
      return { from: p === undefined ? [] : [p.by], person: null };
    },
    madeOwn: (taskId) => madeOwnOf(db, taskId),
    madeFrom(taskId) {
      if (!has("tasks_meta")) return null;
      const r = db.all(`SELECT source_kind AS kind, source_id AS id FROM tasks_meta WHERE id = ? AND ${FROM_CHAT}`, taskId)[0] as
        | { kind: string; id: string }
        | undefined;
      return r === undefined ? null : { type: r.kind === "chat" ? "thread" : "run", id: r.id };
    },
    recordOf(taskId) {
      if (!has("tasks_core")) return null;
      const r = db.all("SELECT record_id FROM tasks_core WHERE id = ?", taskId)[0] as
        | { record_id?: string | null }
        | undefined;
      return r?.record_id ?? null;
    },
    projectOn(recordId) {
      if (!has("projects_project")) return null;
      const r = db.all("SELECT projectId FROM projects_project WHERE recordId = ?", recordId)[0] as
        | { projectId?: string }
        | undefined;
      return r?.projectId ?? null;
    },
    tasksOn(recordId) {
      if (!has("tasks_core")) return [];
      return (db.all("SELECT id FROM tasks_core WHERE record_id = ?", recordId) as { id: string }[]).map((r) => r.id);
    },
    parentOf(taskId) {
      if (!has("tasks_meta")) return null;
      const r = db.all("SELECT parent_task FROM tasks_meta WHERE id = ?", taskId)[0] as
        | { parent_task?: string | null }
        | undefined;
      return r?.parent_task ?? null;
    },
    childrenOf(taskId) {
      if (!has("tasks_meta")) return [];
      return (db.all("SELECT id FROM tasks_meta WHERE parent_task = ?", taskId) as { id: string }[]).map((r) => r.id);
    },
    runOf(runId) {
      if (!has("runs_items")) return null;
      const r = db.all(
        `SELECT ${RUN_ABOUT} AS type, json_extract(subject, '$.id') AS about, thread_id, parent_run FROM runs_items WHERE id = ?`,
        runId,
      )[0] as { type: string | null; about: string | null; thread_id: string | null; parent_run: string | null } | undefined;
      if (!r) return null;
      const known = r.thread_id !== null && has("chat_thread");
      const chat = known ? db.all("SELECT id FROM chat_thread WHERE id = ?", r.thread_id)[0] : undefined;
      return {
        chat: chat === undefined ? null : r.thread_id,
        about: r.type !== null && r.about !== null ? { type: r.type, id: r.about } : null,
        parentRun: r.parent_run,
      };
    },
    runsOn(recordId) {
      if (!has("runs_items")) return [];
      return (
        db.all(
          `SELECT id FROM runs_items WHERE ${RUN_ABOUT} = 'record' AND json_extract(subject, '$.id') = ?`,
          recordId,
        ) as { id: string }[]
      ).map((r) => r.id);
    },
    ownerOfChat(threadId) {
      if (!has("chat_thread")) return null;
      const r = db.all(`SELECT scopeId FROM chat_thread WHERE id = ? AND ${OWNED_CHAT}`, threadId)[0] as
        | { scopeId?: string }
        | undefined;
      return r?.scopeId ?? null;
    },
    chatsOf(ownerId) {
      if (!has("chat_thread")) return [];
      return (db.all(`SELECT id FROM chat_thread WHERE scopeId = ? AND ${OWNED_CHAT}`, ownerId) as { id: string }[]).map(
        (r) => r.id,
      );
    },
  };
}

/** Which agents each task was given to, from what the log says of it: who got it, and who it was taken from. */
export function agentsBefore(events: Iterable<Pick<EventEnvelope, "payload">>): Map<string, string[]> {
  const had = new Map<string, string[]>();
  for (const e of events) {
    // the log hands back what it saved as bytes
    const said = e.payload instanceof Uint8Array ? decodePayload(e.payload) : e.payload;
    const task = pointer(said, "/taskId");
    if (typeof task !== "string" || pointer(said, "/slot") !== "assigned") continue;
    for (const side of ["/from", "/to"]) {
      const id = pointer(said, `${side}/id`);
      if (pointer(said, `${side}/kind`) !== "agent" || typeof id !== "string") continue;
      const known = had.get(task);
      if (known === undefined) had.set(task, [id]);
      else if (!known.includes(id)) known.push(id);
    }
  }
  return had;
}

/** Every task that is filed under a record or another task, given to an agent or made from a chat, every run about something or started by another, and every chat of one, for the look at each start: the ones from before this rule are still elsewhere. */
export function tasksAndChats(db: Pick<HostDb, "all">): string[] {
  const has = (table: string): boolean =>
    db.all("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", table).length > 0;
  const ids = (table: string, where: string): string[] =>
    !has(table)
      ? []
      : (db.all(`SELECT id FROM ${table} WHERE ${where}`) as { id: string }[]).map((r) => r.id);
  return [
    ...ids("tasks_core", "record_id IS NOT NULL OR created_by LIKE 'usr~_%' ESCAPE '~'"),
    ...ids("tasks_meta", "json_extract(working_notes, '$.\"goal.id\"') IS NOT NULL"),
    ...ids("tasks_meta", `parent_task IS NOT NULL OR ${GIVEN_TO_AGENT} OR (${FROM_CHAT}) OR (${ASKS_ACCESS}) OR (${ASKS_YES})`),
    ...ids("runs_items", `${RUN_ABOUT} IN ('record', 'task', 'project', 'automation') OR parent_run IS NOT NULL`),
    ...(has("chat_thread") ? ids("runs_items", "thread_id IN (SELECT id FROM chat_thread)") : []),
    ...ids("chat_thread", OWNED_CHAT),
  ];
}
