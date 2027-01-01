// Waking on the baton (work baton, item 3). A work task passes from its Assigned to its Reviewer to its Approver. When the baton lands on an agent, this wakes that agent in the task's thread:
// an engine turn whose context has a "Your task" section (modules/engine/context.ts) with the role, the brief and the baton tools, so the agent knows what to do and how to finish.
//
//   consumer   engine.task_baton on the task events that can move the baton (created, assigned, transitioned, delegated, escalated, taken, released, withdrawn).
//   once       a row per task (engine_task_baton) keeps the signature of the baton last woken for: state, review loop, holder. The same signature is never woken twice, however many events say it.
//   holder     an agent holder is woken. A group or role holder is offered to its agent members (the first tasks.take holds it and the rest stop). A person holder is left to their Needs you.
//   answers    a child Answer or Unblock task that finished wakes the holder of its parent again, once, because the work was waiting on it.
//   asker      the turn runs for a person: the one who asked for the work, the one who started it, the person an agent made it for, or a Space automation's runs-as person; never the owner of
//              the agent merely for owning it. Without a person nothing is woken and the task says why.
//   no silent stop  a woken agent whose turn ends with the baton where it was (no submit, ask, block, review or decide) is nudged once in the thread and woken again. If the baton still has not moved
//                   after nudgeMinutes (the step's, default 30), a person gets a task in Needs you: the one the task escalates to, else the person who asked.
//   no secret  nothing here reads or writes a Vault value; the turn's context names tools and ids only.
import { wordsOf } from "../filled-by.ts";
import { OWN_THREAD } from "../../../agent/src/turn-engine/home-turn.ts";
import type { TurnEngine } from "../../../agent/src/turn-engine/engine.ts";
import { ensure, sqlMessages, withMessageId } from "../projections.ts";
import { automationMark, isOutsideTrigger } from "../../../lib/automation-content.ts";
import type { EngineCtx } from "../projections.ts";
import { failureWhy } from "../../../lib/words/failure.ts";
import { engineThreadOf } from "../thread-open.ts";
import type { ThreadGet } from "../thread-open.ts";
import { keptWord } from "../word.ts";
import { stateOf } from "./control.ts";
import { TERMS } from "../../../lib/words/terms.ts";
import { crutchFired } from "../../../lib/crutches.ts";

type Obj = Record<string, unknown>;
export interface Who {
  kind: string;
  id: string;
}
export interface BatonTask {
  id: string;
  kind: string;
  title: string;
  state: string;
  assigned: Who;
  reviewer?: Who;
  approver?: Who;
  takenBy?: string;
  parentTaskId?: string;
  threadId?: string;
  createdBy: string;
  reviewLoops: number;
  source?: { kind: string; id: string };
  workingNotes: Record<string, string>;
  recordId?: string;
  blocked?: boolean;
  workerThread?: string;
  actions?: Array<{ key: string; label?: string }>;
}
/** What the baton needs of the server: a way to call a capability (as the server, or as a person), the clock, and a log. The consumer, the clock job and the turn-end hook all pass one, so none of them
 *  holds on to the ctx of a call that has finished. */
export interface BatonHost {
  call(cap: string, input: unknown, as?: string): Promise<unknown>;
  now?: () => number;
  log?: (msg: string, attrs?: Record<string, unknown>) => void;
}
type Db = EngineCtx["db"];
const clockOf = (host: BatonHost): number => (host.now ?? Date.now)();

const MAX_OFFERED = 5;
const HISTORY = 30;
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const isPerson = (id: unknown): id is string => typeof id === "string" && id.startsWith("usr_");
const isAgentId = (id: unknown): id is string => typeof id === "string" && id.startsWith("agt_");
/** What a task that waits for a person says in its thread, once. */
export const WAITING_NOTE = "baton.waiting";
export const WAITING_LINE =
  "This came from an automation and has nobody's permission to act yet. Open it to run it as yourself.";
export const WAITING_LINE_CHANGED =
  "The automation that made this now runs as someone else, so this work waits for a person. Open it to run it as yourself.";
export const WAITING_LINE_AGENT =
  "An agent made this task, and no person's permission to act on it is on record. Open it to run it as yourself.";
export const WAITING_LINE_OTHER =
  "Nobody asked for this work, so it has nobody's permission to act yet. Open it to run it as yourself.";

const ensureBaton = ensure;

export interface BatonRow {
  taskId: string;
  sig: string;
  woken: string[];
  answered: string[];
  threadId?: string;
  asker?: string;
  wokeAt: number;
  turnEndedAt?: number;
  nudgedAt?: number;
  escalatedAt?: number;
  leadToldAt?: number;
}
const arr = (v: unknown): string[] => {
  try {
    const p = JSON.parse(String(v)) as unknown;
    return Array.isArray(p) ? p.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
};
export function batonRow(db: EngineCtx["db"], taskId: string): BatonRow | undefined {
  ensureBaton(db);
  const r = db.all("SELECT * FROM engine_task_baton WHERE task_id = ?", taskId)[0] as Obj | undefined;
  if (!r) return undefined;
  const n = (v: unknown): number | undefined => (typeof v === "number" ? v : undefined);
  return {
    taskId,
    sig: str(r["sig"]),
    woken: arr(r["woken"]),
    answered: arr(r["answered"]),
    ...(r["thread_id"] ? { threadId: str(r["thread_id"]) } : {}),
    ...(r["asker"] ? { asker: str(r["asker"]) } : {}),
    wokeAt: Number(r["woke_at"]),
    ...(n(r["turn_ended_at"]) !== undefined ? { turnEndedAt: n(r["turn_ended_at"])! } : {}),
    ...(n(r["nudged_at"]) !== undefined ? { nudgedAt: n(r["nudged_at"])! } : {}),
    ...(n(r["escalated_at"]) !== undefined ? { escalatedAt: n(r["escalated_at"])! } : {}),
    ...(n(r["lead_told_at"]) !== undefined ? { leadToldAt: n(r["lead_told_at"])! } : {}),
  };
}
export function saveBaton(db: EngineCtx["db"], b: BatonRow): void {
  ensureBaton(db);
  db.run(
    "INSERT OR REPLACE INTO engine_task_baton (task_id, sig, woken, answered, thread_id, asker, woke_at, turn_ended_at, nudged_at, escalated_at, lead_told_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    b.taskId,
    b.sig,
    JSON.stringify(b.woken),
    JSON.stringify(b.answered),
    b.threadId ?? null,
    b.asker ?? null,
    b.wokeAt,
    b.turnEndedAt ?? null,
    b.nudgedAt ?? null,
    b.escalatedAt ?? null,
    b.leadToldAt ?? null,
  );
}
/** One fact written after something was awaited. Only while the same holder still has the work: a row read earlier must never be written over one that has moved on. */
function note(db: Db, row: BatonRow, column: "lead_told_at" | "escalated_at" | "reminded", at: number): void {
  const set = column === "reminded" ? "nudged_at = ?1, turn_ended_at = ?1" : `${column} = ?1`;
  db.run(`UPDATE engine_task_baton SET ${set} WHERE task_id = ?2 AND sig = ?3`, at, row.taskId, row.sig);
}
export function dropBaton(db: EngineCtx["db"], taskId: string): void {
  ensureBaton(db);
  db.run("DELETE FROM engine_task_baton WHERE task_id = ?", taskId);
}

/** Whose move it is: the Assigned while the work is open, the Reviewer in review, the Approver in approval. Nobody once the task is finished. */
export function holderOf(
  t: Pick<BatonTask, "state" | "assigned" | "reviewer" | "approver">,
): { role: "assigned" | "reviewer" | "approver"; who: Who } | null {
  if (t.state === "todo" || t.state === "doing") return { role: "assigned", who: t.assigned };
  if (t.state === "in_review" && t.reviewer) return { role: "reviewer", who: t.reviewer };
  if (t.state === "awaiting_approval" && t.approver) return { role: "approver", who: t.approver };
  return null;
}
export const signatureOf = (t: BatonTask, h: { role: string; who: Who }): string =>
  `${h.role}|${t.reviewLoops}|${h.who.kind}:${h.who.id}`;

/** What a wake for a task is about: the same step with the same holder is the same thing, an answer that came in is a new one. */
const aboutTask = (taskId: string, sig: string, answered?: string): string =>
  `task:${taskId}:${sig}${answered ? `:${answered}` : ""}`;

const runsOutside = (host: BatonHost, agentId: string): Promise<boolean> =>
  host.call("agents.get", { agentId }).then(
    (r) => (r as { agent?: { runtime?: string } } | null)?.agent?.runtime === "outside",
    () => false,
  );

/**
 * The person a turn runs for: who asked for the work (the task's creator, or the person who started it, baton.owner). A task a service made (an Automation's step, a form, a timer) has nobody else:
 * owning the agent it went to, owning the Automation's Run or being named its reviewer is not a yes to act now (owner ruling 2 Nov, lead 12 Nov): a Space automation's task runs for the
 * person who turned it on, while they may, and anything else waits until a person starts it. A task an agent made runs for the person the agent was acting for when it made it.
 */
export async function askerOf(host: BatonHost, t: BatonTask): Promise<string | undefined> {
  return (await askerFor(host, t)).asker;
}

/** askerOf with the reason a task acts for nobody, in the words its page shows. */
export async function askerFor(
  host: BatonHost,
  t: BatonTask,
): Promise<{ asker?: string; line?: string; automation?: AutomationAsker }> {
  if (isPerson(t.createdBy)) return { asker: t.createdBy };
  const starter = t.workingNotes["baton.owner"];
  if (isPerson(starter)) {
    // the person who started (or handed on) a task a service made: they must still be able to give this agent work, checked at every wake (review 12 Nov, 5)
    if (serviceMade(t) && t.assigned.kind === "agent") {
      const u = (await host.call("agents.outside.usable", { agentId: t.assigned.id }, starter).catch(() => null)) as {
        usable?: boolean;
      } | null;
      if (u?.usable !== true)
        return {
          line: "The person who started this can no longer give this agent work. Open it to run it as yourself.",
        };
    }
    return { asker: starter };
  }
  if (!isAgentId(t.createdBy)) {
    // a Space automation's step: it runs as the person who turned the automation on, while they still may (lead 12 Nov); anything else waits for a person
    const auto = await automationAsker(host, t);
    if (auto?.asker) return { asker: auto.asker, automation: auto };
    return { line: auto?.line ?? (t.source?.kind === "run" ? WAITING_LINE : WAITING_LINE_OTHER) };
  }
  // a task an agent made acts for the person that agent was acting for when it made it (tasks.create records it from the session); an older task with none on record waits for a person,
  // never falling back to the agent's owner (lead 12 Nov)
  const actingFor = t.workingNotes["baton.acting_for"];
  if (isPerson(actingFor)) return { asker: actingFor };
  return { line: WAITING_LINE_AGENT };
}

export interface AutomationAsker {
  automationId: string;
  asker?: string;
  trigger?: string;
  line?: string;
}

/** The Automation and trigger of a task its own Run's step made (the note binds only when that Automation's service made it), or null. */
function automationMade(t: BatonTask): { automationId: string; trigger: string } | null {
  const automationId = t.workingNotes["automation.id"];
  if (
    typeof automationId !== "string" ||
    !/^aut_[a-z0-9]+$/.test(automationId) ||
    t.createdBy !== `svc_${automationId.slice(4)}`
  )
    return null;
  return { automationId, trigger: t.workingNotes["automation.trigger"] ?? "" };
}

/** A task a service made (an Automation's step, a form, a timer): its asker is decided again at every wake, never carried from an earlier one. */
const serviceMade = (t: BatonTask): boolean => !isPerson(t.createdBy) && !isAgentId(t.createdBy);

/**
 * Before a task is woken again (after a restart, a nudge, an escalation): the person it was woken for still holds, asked again for a task a service made (a suspended person, a republish by
 * someone else or an agent's clear in the meantime are seen; review 12 Nov, 2). When they no longer hold, the task waits with the line that says why.
 */
async function stillAsker(host: BatonHost, t: BatonTask, saved: string | undefined): Promise<string | undefined> {
  if (!serviceMade(t)) return saved ?? (isPerson(t.createdBy) ? t.createdBy : undefined);
  const now = await askerFor(host, t);
  if (now.asker !== undefined && now.asker === saved) return saved;
  await writeWaiting(
    host,
    t,
    now.line ??
      (now.asker !== undefined
        ? `${WAITING_LINE_CHANGED}`
        : t.source?.kind === "run"
          ? WAITING_LINE
          : WAITING_LINE_OTHER),
  );
  return undefined;
}

async function writeWaiting(host: BatonHost, t: BatonTask, body: string): Promise<void> {
  if (t.workingNotes[WAITING_NOTE] === body) return;
  await host
    .call("tasks.working_notes.set", {
      taskId: t.id,
      key: WAITING_NOTE,
      value: body,
      idempotencyKey: `baton-waiting:${t.id}:${body.length}:${clockOf(host)}`,
    })
    .catch((e: unknown) =>
      host.log?.("the waiting line could not be written", {
        taskId: t.id,
        error: e instanceof Error ? e.message : String(e),
      }),
    );
}

/**
 * The runs-as person of the Space automation whose step made this task, checked now: they turned it on (or published it), are an active member, may ask this agent, and the agent is not someone's
 * Assistant or own computer's agent. The task names its automation only when that automation's own service made it, so nobody else's task can borrow it.
 */
async function automationAsker(host: BatonHost, t: BatonTask): Promise<AutomationAsker | undefined> {
  const automationId = t.workingNotes["automation.id"];
  if (t.source?.kind !== "run" || typeof automationId !== "string" || !/^aut_[a-z0-9]+$/.test(automationId))
    return undefined;
  if (t.createdBy !== `svc_${automationId.slice(4)}`) return undefined;
  const agentId = t.assigned.kind === "agent" ? t.assigned.id : undefined;
  let r: { kind?: string; runsAs?: string; name?: string; trigger?: string; ok?: boolean; line?: string } | null = null;
  try {
    r = (await host.call("automations.runs_as.get", {
      automationId,
      runId: t.source.id,
      ...(agentId ? { agentId } : {}),
    })) as typeof r;
  } catch (e) {
    host.log?.("the automation's runs-as person could not be read", {
      taskId: t.id,
      error: e instanceof Error ? e.message : String(e),
    });
    return { automationId };
  }
  const base: AutomationAsker = { automationId, ...(r?.trigger ? { trigger: r.trigger } : {}) };
  if (!r?.ok || !isPerson(r.runsAs)) return { ...base, ...(r?.line ? { line: r.line } : {}) };
  if (agentId) {
    const u = (await host.call("agents.outside.usable", { agentId }, r.runsAs).catch(() => null)) as {
      usable?: boolean;
    } | null;
    if (u?.usable !== true) {
      const agentName =
        ((await host.call("agents.get", { agentId }).catch(() => null)) as { agent?: { name?: string } } | null)?.agent
          ?.name ?? "this agent";
      return {
        ...base,
        line: `${r.name ?? "The person who turned this automation on"} turned this automation on and can no longer ask ${agentName}. Open it to run it as yourself.`,
      };
    }
  }
  return { ...base, asker: r.runsAs };
}

async function agentMembers(host: BatonHost, who: Who): Promise<string[]> {
  try {
    const members =
      who.kind === "group"
        ? (
            (await host.call("access.groups.get", { groupId: who.id })) as {
              group?: { members?: Array<{ kind?: string; id?: string }> };
            }
          ).group?.members
        : (
            (await host.call("access.roles.get", { roleId: who.id })) as {
              holders?: Array<{ kind?: string; id?: string }>;
            }
          ).holders;
    return (members ?? [])
      .filter((m) => m.kind === "agent" && typeof m.id === "string")
      .map((m) => m.id as string)
      .slice(0, MAX_OFFERED);
  } catch {
    return [];
  }
}

/** May the work of this goal wake its agents now. A goal that cannot be read does not hold work back. */
export async function goalGoes(host: BatonHost, goalId: string): Promise<boolean> {
  try {
    return ((await host.call("goals.go", { goalId })) as { go?: boolean } | null)?.go !== false;
  } catch {
    return true;
  }
}

/** The agents to wake for a holder. A taken group task is held by the one who took it, who is already working, so nobody else is woken. */
export async function agentsToWake(host: BatonHost, t: BatonTask, who: Who): Promise<string[]> {
  if (who.kind === "agent") return [who.id];
  if ((who.kind === "group" || who.kind === "role") && t.takenBy === undefined) return agentMembers(host, who);
  return [];
}

async function readTask(host: BatonHost, id: string): Promise<BatonTask | undefined> {
  try {
    return ((await host.call("tasks.get", { taskId: id })) as { task?: BatonTask }).task;
  } catch {
    return undefined;
  }
}

interface ThreadOut {
  thread: {
    kind?: string;
    scopeType?: string;
    scopeId?: string;
    agents: Array<{ agentId: string; mode: "lead" | "listen"; model?: string; accountRef?: string; watches?: unknown }>;
  };
}
type Reader = (cap: string, input: unknown) => Promise<unknown>;

/** A task can sit in somebody else's chat. An agent that is not in that chat is never added to it for the task: it works in the task's own chat. */
async function mayWorkIn(host: BatonHost, t: BatonTask, threadId: string, agentIds: string[]): Promise<boolean> {
  try {
    const { thread } = (await host.call("threads.get", { threadId })) as ThreadOut;
    if (thread.scopeType === "task" && thread.scopeId === t.id) return true;
    return agentIds.every((id) => thread.agents.some((a) => a.agentId === id));
  } catch {
    return true; // a chat that cannot be read cannot be joined either: the wake says so where it opens it
  }
}

/** The thread of a task, made when the task has none. chat.start is one thread per task, so asking again returns the same one. */
async function threadOf(host: BatonHost, t: BatonTask, agentIds: string[], asker: string): Promise<string | undefined> {
  if (t.threadId && (await mayWorkIn(host, t, t.threadId, agentIds))) return t.threadId;
  try {
    const made = (await host.call(
      "chat.start",
      {
        kind: "chat",
        agentIds,
        scopeType: "task",
        scopeId: t.id,
        title: t.title,
        idempotencyKey: `task-thread:${t.id}`,
      },
      asker,
    )) as { thread?: { threadId?: string } };
    const id = made.thread?.threadId;
    // the thread chat could not make with the task is linked now, in one write, so the task page and the run page find it
    if (id && !t.threadId)
      await host.call("tasks.update", { taskId: t.id, threadId: id }).catch((e: unknown) =>
        host.log?.("a task could not be linked to its thread", {
          taskId: t.id,
          error: e instanceof Error ? e.message : String(e),
        }),
      );
    return id;
  } catch (e) {
    host.log?.("the thread of a task could not be made", {
      taskId: t.id,
      error: e instanceof Error ? e.message : String(e),
    });
    return undefined;
  }
}

/** Open the task's thread in the engine for this asker, with the agents chat knows, and the agent that is about to be woken among them. */
export async function openThread(
  db: Db,
  host: BatonHost,
  engine: TurnEngine,
  threadId: string,
  agentId: string,
  asker: string,
  readAs?: string,
): Promise<boolean> {
  // a task thread is the server's to read: whoever made the task (a service, for a Space automation) owns it, and the person it runs for need not be able to open it.
  // A goal's chat is a private chat of its owner: it is read as them (readAs).
  const read: Reader = (cap, input) => (readAs ? host.call(cap, input, readAs) : host.call(cap, input));
  let open = true;
  try {
    engine.agents(threadId);
  } catch (e) {
    if (!(e instanceof RangeError)) throw e;
    open = false;
  }
  let got: ThreadOut;
  try {
    got = (await read("threads.get", { threadId })) as ThreadOut;
  } catch (e) {
    host.log?.("the thread of a task could not be read", {
      threadId,
      error: e instanceof Error ? e.message : String(e),
    });
    return false;
  }
  if (!got.thread.agents.some((a) => a.agentId === agentId)) {
    try {
      await (readAs
        ? host.call("threads.add_agent", { threadId, agentId, mode: "listen" }, readAs)
        : host.call("threads.add_agent", { threadId, agentId, mode: "listen" }));
      got.thread.agents.push({ agentId, mode: "listen" });
    } catch (e) {
      host.log?.("an agent could not join the thread of its task", {
        threadId,
        agentId,
        error: e instanceof Error ? e.message : String(e),
      });
      return false;
    }
  }
  // the same thread a new message opens (thread-open.ts), so whoever leads the chat still answers in it after a wake
  const built = await engineThreadOf({
    threadId,
    got: got as unknown as ThreadGet,
    read,
    agentInfo: (id) =>
      read("agents.get", { agentId: id }).then(
        (r) => (r as { agent?: { model?: string; runtime?: string } } | null)?.agent ?? null,
      ),
    saved: (id) => {
      ensure(db);
      return stateOf({ db } as EngineCtx, threadId, id);
    },
  });
  if (open) {
    for (const a of built.agents) engine.engage(threadId, a);
    engine.setStarter(threadId, asker);
    return true;
  }
  // first time this host sees the thread: the window the agent reads as history, oldest first, under chat's own ids
  const store = sqlMessages(db, () => clockOf(host));
  if (store.recent(threadId, 1).length === 0) {
    try {
      const list = (await read("chat.messages.list", { threadId, limit: HISTORY })) as {
        messages: Array<{
          messageId: string;
          threadSeq?: number;
          author: { id: string };
          filledBy?: string;
          body: string;
          depth?: number;
        }>;
      };
      for (const r of [...list.messages].sort((a, b) => (a.threadSeq ?? 0) - (b.threadSeq ?? 0))) {
        if (store.get(r.messageId)) continue;
        withMessageId(r.messageId, () =>
          store.append({
            id: r.messageId,
            threadId,
            author: wordsOf(r),
            mentions: [],
            depth: r.depth ?? 0,
            body: r.body,
          }),
        );
      }
    } catch {
      /* an empty history still gives the agent its task section */
    }
  }
  try {
    engine.openThread({ ...built, starter: asker });
  } catch (e) {
    if (!(e instanceof RangeError)) throw e;
  }
  return true;
}

/** The agent that holds the baton may use the task: its own grant, because an agent's reach is the least of its own and the person's. The task exists in access only once the call that made it has committed, which is why this is done here, as the person who asked (they own it; the server itself may not share). */
async function shareTask(host: BatonHost, taskId: string, agentId: string, asker: string): Promise<void> {
  try {
    await host.call(
      "access.share",
      {
        resource: { type: "task", id: taskId },
        subject: { kind: "agent", id: agentId },
        level: "use",
        source: `baton:${taskId}`,
        idempotencyKey: `baton-share:${taskId}:${agentId}:${globalThis.crypto.randomUUID()}`,
      },
      asker,
    );
  } catch (e) {
    host.log?.("an agent could not be given its task", {
      taskId,
      agentId,
      error: e instanceof Error ? e.message : String(e),
    });
  }
}

export interface TaskEvent {
  name: string;
  id?: string;
  payload: Obj;
}

/**
 * One task event. Reads the task, works out whose move it is, and wakes the agent when the baton is new. Returns the agents woken (for the log and the tests).
 * `engine` is null where the runtime is not running on this host; nothing is recorded then, so a host that has it wakes the agent when it reads the event.
 */
export async function onTaskEvent(
  ctx: Pick<EngineCtx, "db">,
  host: BatonHost,
  engine: TurnEngine | null,
  event: TaskEvent,
): Promise<string[]> {
  ensureBaton(ctx.db);
  const taskId = str(event.payload["taskId"]);
  if (taskId === "" || !engine) return [];
  let task = await readTask(host, taskId);
  if (!task) return [];
  let answeredChild: string | undefined;
  // a person pressed Start again on the card of an agent that stopped
  let startAgain = false;
  // the children of a parent need its holder: all finished, or one is blocked or asks. Once per reason and child, however many times the event is read.
  if (event.name === "task.children_settled")
    answeredChild = `settled:${str(event.payload["reason"])}:${str(event.payload["childId"])}`;
  // a question or a block that finished: the work it waited on goes on
  if (
    (task.kind === "answer" || task.kind === "unblock") &&
    task.parentTaskId &&
    (task.state === "done" || task.state === "canceled")
  ) {
    // the card of an agent that stopped, answered with Leave it: the agent stays stopped. A block the agent raised itself has no such note, and there it must hear the no
    if (task.state === "canceled" && task.workingNotes["baton.stopped_at"] !== undefined) return [];
    answeredChild = task.id;
    startAgain = task.kind === "unblock" && task.state === "done" && task.workingNotes["baton.stopped_at"] !== undefined;
    task = await readTask(host, task.parentTaskId);
    if (!task) return [];
  }
  // any task an agent holds starts it: work, and a request (Answer, Review, Approve, Unblock) given or handed to an agent, which it answers with tasks_act
  // a goal's root task is held by the goal itself: the goals module wakes its lead in the goal chat (goal-wake.ts), never the baton
  if (task.workingNotes["goal.root"] === "1") return [];
  // the work of a paused, drafted or ended goal waits: nothing is recorded, so goal.resumed finds the baton new
  if (task.workingNotes["goal.id"] && !(await goalGoes(host, task.workingNotes["goal.id"]))) return [];
  // a task that waits on others starts when they are done (task.ready); nothing is recorded, so that event finds the baton new
  if (task.blocked === true && answeredChild === undefined) return [];
  // the parent of a plan is held by whoever made the plan, who is at work already: its children wake it, nothing else does
  if (task.workingNotes["plan.parent"] === "1" && answeredChild === undefined) return [];
  const holder = holderOf(task);
  const before = batonRow(ctx.db, task.id);
  if (!holder) {
    // the person cancelled the task: the agents it woke stop, through the same durable Stop as a press (their rows say stopping before this answers, so a restart does not bring them back)
    if (task.state === "canceled" && before?.threadId) {
      for (const was of before.woken) {
        try {
          await engine.stop(before.threadId, { agentId: was, reason: "stop" });
        } catch (e) {
          host.log?.("the agent of a cancelled task could not be stopped", {
            taskId: task.id,
            agentId: was,
            error: e instanceof Error ? e.message : String(e),
          });
        }
      }
    }
    if (before) dropBaton(ctx.db, task.id);
    return [];
  }
  const sig = signatureOf(task, holder);
  const fresh = before?.sig !== sig;
  if (!fresh && !(answeredChild && !before?.answered.includes(answeredChild))) return [];
  // a crew job or a helper does this work in its own thread, and it is already running: the baton does not start a second turn
  const worker = task.workingNotes["worker.kind"];
  if (task.kind === "work" && holder.role === "assigned" && worker !== undefined)
    return startAgain && worker === "helper" && !fresh && before && answeredChild
      ? helperAgain(ctx, host, engine, task, holder.who.id, before, answeredChild)
      : startWorker(ctx, host, engine, task, holder.who, worker, sig, before);
  const targets = await agentsToWake(host, task, holder.who);
  // the step was given to someone else (the same seat, another holder): the agent woken for it stops, so two agents never work the same step. A baton that moved on because the agent
  // handed it in, reviewed or decided is not this: that agent's turn is still finishing its own tool call and must end by itself.
  const sameSeat = before !== undefined && before.sig.split("|")[0] === holder.role;
  if (fresh && sameSeat && before?.threadId) {
    for (const was of before.woken) {
      if (targets.includes(was)) continue;
      try {
        await engine.stop(before.threadId, { agentId: was, reason: "moved" });
      } catch (e) {
        host.log?.("the agent the task left could not be stopped", {
          taskId: task.id,
          agentId: was,
          error: e instanceof Error ? e.message : String(e),
        });
      }
    }
  }
  const answered = [...(fresh ? [] : (before?.answered ?? [])), ...(answeredChild ? [answeredChild] : [])].slice(-50);
  const who = await askerFor(host, task);
  const asker = who.asker;
  const now = clockOf(host);
  if (targets.length === 0) {
    saveBaton(ctx.db, { taskId: task.id, sig, woken: [], answered, wokeAt: now, ...(asker ? { asker } : {}) });
    return [];
  }
  if (!asker) {
    host.log?.("an agent holds the baton of a task nobody asked for, so it was not woken", {
      taskId: task.id,
      role: holder.role,
    });
    // the task says so on its page, once (a task a service made has no thread yet): a person who starts it becomes the one the agent acts for, and the line goes (tasks stampStarter)
    await writeWaiting(host, task, who.line ?? (task.source?.kind === "run" ? WAITING_LINE : WAITING_LINE_OTHER));
    return [];
  }
  const threadId = await threadOf(host, task, targets, asker);
  if (!threadId) return [];
  // a task an Automation's Run made from outside (an email, a form, a webhook) carries a stranger's words in its brief: its thread is marked as holding outside content for the person the turn
  // acts for (only they clear it by speaking, gate grants.ts), whoever that person is: the runs-as person, or someone who started or was handed the task (pass 2, 2). It keeps the mode it has
  // (Auto by default), like a chat where the agent read a page. No mark, no wake: this throws, and the event is delivered again.
  const made = automationMade(task);
  if (made !== null && isOutsideTrigger(made.trigger))
    await host.call("gate.taint.mark", {
      threads: [threadId],
      source: automationMark(made.automationId, made.trigger, asker),
    });
  // an automation's work acting for the person who turned it on: the audit says which automation, what set it off and for whom, so an admin sees why their name is on an act they did not press
  if (who.automation && fresh) {
    await host
      .call("audit.append", {
        action: "automation.acts_for",
        class: "sensitive",
        resource: { type: "automation", id: who.automation.automationId },
        onBehalfOf: { kind: "person", id: asker },
        detail: {
          trigger: who.automation.trigger ?? null,
          taskId: task.id,
          agentIds: targets,
          runId: task.source?.id ?? null,
          role: holder.role,
        },
      })
      .catch((e: unknown) =>
        host.log?.("the automation's act could not be audited", {
          taskId: task.id,
          error: e instanceof Error ? e.message : String(e),
        }),
      );
    if (task.workingNotes[WAITING_NOTE] !== undefined)
      await host
        .call("tasks.working_notes.delete", {
          taskId: task.id,
          key: WAITING_NOTE,
          idempotencyKey: `baton-waiting-off:${task.id}:${sig}`,
        })
        .catch(() => undefined);
  }
  const woken: string[] = [];
  let outside = false;
  for (const agentId of targets) {
    await shareTask(host, task.id, agentId, asker);
    if (!(await openThread(ctx.db, host, engine, threadId, agentId, asker))) continue;
    // an agent that runs outside Vyre is not woken: the task waits in its queue. Its owner's tasks only; the queue checks that.
    if (await runsOutside(host, agentId)) {
      const q = (await host
        .call("agents.outside.enqueue", {
          agentId,
          kind: "task",
          threadId,
          taskId: task.id,
          asker,
          title: task.title,
          text: task.workingNotes["brief"] ?? task.title,
        })
        .catch(() => null)) as { queued?: boolean } | null;
      if (q?.queued === true) {
        woken.push(agentId);
        outside = true;
      }
      continue;
    }
    engine.wake(threadId, agentId, { about: aboutTask(task.id, sig, answeredChild), from: asker, word: keptWord(ctx.db, task.id) });
    woken.push(agentId);
  }
  // an outside agent has no turn this host sees end: its clock starts when the task is queued, and the sweep nudges it, then hands it to a person
  saveBaton(ctx.db, {
    taskId: task.id,
    sig,
    woken,
    answered,
    threadId,
    asker,
    wokeAt: now,
    ...(outside ? { turnEndedAt: now } : {}),
  });
  // the work has started, and the status says so for everyone looking; only the state table moves it
  if (task.kind === "work" && holder.role === "assigned" && task.state === "todo" && woken.length > 0)
    await host.call("tasks.transition", { taskId: task.id, to: "doing", expectedFrom: "todo" }).catch((e: unknown) =>
      host.log?.("a woken task could not be marked as started", {
        taskId: task.id,
        error: e instanceof Error ? e.message : String(e),
      }),
    );
  return woken;
}

/** A helper that stopped is started again in its own chat, which holds its brief and what it did. That turn reports to the chat above when it ends, as its first one did. The chat may be private, so it is read as the person the helper works for. */
async function helperAgain(ctx: Pick<EngineCtx, "db">, host: BatonHost, engine: TurnEngine, task: BatonTask, agentId: string, before: BatonRow, card: string): Promise<string[]> {
  const asker = await stillAsker(host, task, before.asker);
  if (!asker || !before.threadId || !(await openThread(ctx.db, host, engine, before.threadId, agentId, asker, asker))) return [];
  engine.wake(before.threadId, agentId, { about: aboutTask(task.id, before.sig, card), from: asker, word: keptWord(ctx.db, task.id) });
  saveBaton(ctx.db, { taskId: task.id, sig: before.sig, woken: [agentId], answered: [...before.answered, card].slice(-50), threadId: before.threadId, asker, wokeAt: clockOf(host) });
  return [agentId];
}

/** The work of a task runs in a crew job or a helper thread. A planned crew child starts its job here; a job or helper that is bound already gets a baton row, so a turn that ends on it is noticed. */
async function startWorker(
  ctx: Pick<EngineCtx, "db">,
  host: BatonHost,
  engine: TurnEngine,
  task: BatonTask,
  who: Who,
  worker: string,
  sig: string,
  before: BatonRow | undefined,
): Promise<string[]> {
  if (before?.sig === sig) return [];
  const asker = await askerOf(host, task);
  if (!asker || who.kind !== "agent") return [];
  if (task.workerThread) {
    // from here a row watches this thread: an end that arrives after the row is gone is old news and must not be replayed when the task is reopened
    watched.add(task.workerThread);
    saveBaton(ctx.db, {
      taskId: task.id,
      sig,
      woken: worker === "helper" ? [who.id] : [],
      answered: [],
      threadId: task.workerThread,
      asker,
      wokeAt: clockOf(host),
    });
    const early = endedEarly.get(task.workerThread);
    if (early && endedEarly.delete(task.workerThread)) await onTurnEnded(ctx, host, engine, early);
    return [];
  }
  const projectId = task.workingNotes["worker.project"];
  const origin = task.source?.kind === "chat" ? task.source.id : task.workingNotes["thread.origin"];
  if (worker !== "crew" || !projectId || !origin) return [];
  try {
    await host.call(
      "engine.crew.start",
      {
        threadId: origin,
        projectId,
        teammateId: who.id,
        title: task.title.slice(0, 120),
        brief: task.workingNotes["brief"] ?? task.title,
        taskId: task.id,
        idempotencyKey: `task-crew:${task.id}`,
      },
      asker,
    );
    return [who.id];
  } catch (e) {
    host.log?.("a planned crew task could not start", {
      taskId: task.id,
      error: e instanceof Error ? e.message : String(e),
    });
    return [];
  }
}

/** After a restart: every open task an agent holds and nothing blocks is picked up from its own state. A baton never woken is woken now; one cut off mid-turn, with no turn left to recover, is woken again. No polling: this runs once, at boot. */
export async function resumeTasks(ctx: Pick<EngineCtx, "db">, host: BatonHost, engine: TurnEngine): Promise<string[]> {
  ensureBaton(ctx.db);
  const out: string[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 40; page++) {
    const got = (await host.call("tasks.list", {
      scope: "all",
      states: ["todo", "doing", "in_review", "awaiting_approval"],
      kinds: ["work", "approve", "review", "answer", "unblock"],
      limit: 500,
      ...(cursor ? { cursor } : {}),
    })) as { tasks?: BatonTask[]; next?: string };
    for (const t of got.tasks ?? []) {
      const holder = holderOf(t);
      if (!holder || holder.who.kind !== "agent" || t.blocked === true) continue;
      const row = batonRow(ctx.db, t.id);
      if (!row) {
        try {
          out.push(...(await onTaskEvent(ctx, host, engine, { name: "task.ready", payload: { taskId: t.id } })));
        } catch (e) {
          host.log?.("a waiting task could not be picked up after a restart", {
            taskId: t.id,
            error: e instanceof Error ? e.message : String(e),
          });
        }
        continue;
      }
      if (row.sig !== signatureOf(t, holder) || row.turnEndedAt !== undefined || !row.threadId) continue;
      let busy = false;
      try {
        busy = engine.turns(row.threadId).some((x) => x.state === "running" || x.state === "waiting");
      } catch {
        /* not open on this host yet */
      }
      // its wake waits for a full AI plan and goes on by itself: a second wake would do the work twice
      busy ||=
        ctx.db.all(
          "SELECT 1 FROM engine_thread_queue WHERE thread_id = ? AND agent_id = ? AND state = 'queued' AND held_until IS NOT NULL LIMIT 1",
          row.threadId,
          holder.who.id,
        ).length > 0;
      if (busy || (await runsOutside(host, holder.who.id))) continue;
      // a row with no asker was never woken for a person: it is picked up only when one starts it (askerOf), never as its creator when that is a service
      const resumeAs = await stillAsker(host, t, row.asker);
      if (resumeAs === undefined) continue;
      if (await openThread(ctx.db, host, engine, row.threadId, holder.who.id, resumeAs)) {
        engine.wake(row.threadId, holder.who.id, { about: aboutTask(t.id, row.sig), from: resumeAs, word: keptWord(ctx.db, t.id) });
        out.push(holder.who.id);
      }
    }
    cursor = got.next;
    if (!cursor) break;
  }
  return out;
}

// ---- no silent stops ----

export const DEFAULT_NUDGE_MINUTES = 30;
const MINUTE = 60_000;
const FINISH: Readonly<Record<string, string>> = {
  assigned:
    "task_submit when the work is done, task_ask if only a person can tell you something, task_block if something stops you",
  reviewer: "task_review: approve, or send_back with numbered fixes",
  approver: "task_decide: approve, or reject with a reason",
};
/** The one call a turn on a request ends with: tasks_act and the actions the request offers. */
export function finishOf(task: Pick<BatonTask, "kind"> & { actions?: Array<{ key: string }> }, role: string): string {
  if (task.kind === "work") return FINISH[role] ?? FINISH["assigned"]!;
  const keys = (task.actions ?? []).map((a) => a.key).filter((k) => k !== "delegate" && k !== "snooze");
  return `tasks_act {taskId, action: ${keys.length > 0 ? keys.join(" | ") : "the action the request offers"}, note}`;
}
export interface TurnEnd {
  type: "turn.completed" | "turn.failed" | "turn.cancelled";
  threadId: string;
  agentId: string;
  /** why a failed turn failed (the engine's code) */
  code?: string;
  /** why a cancelled turn was stopped: "closing" (the server stops) and "paused" (the agent) are not a person's Stop */
  reason?: string;
}
/** Why the last turn of a task's holder failed, so the person it goes to is told the cause in words: kept while this server runs (after a restart the item says only that the agent stopped). */
const lastFailure = new Map<string, string>();

/** A turn that ended in a thread no baton watches yet: a helper can end before its row is written. Read once by startWorker; only the newest are kept. */
const endedEarly = new Map<string, TurnEnd>();
const watched = new Set<string>();
const EARLY_KEPT = 200;

const nudgeMinutesOf = (t: BatonTask): number => {
  const n = Number(t.workingNotes["baton.nudge_minutes"]);
  return Number.isFinite(n) && n >= 1 ? n : DEFAULT_NUDGE_MINUTES;
};
const rowsOfThread = (db: Db, threadId: string): BatonRow[] => {
  ensureBaton(db);
  return (db.all("SELECT task_id FROM engine_task_baton WHERE thread_id = ?", threadId) as Obj[])
    .map((r) => batonRow(db, str(r["task_id"])))
    .filter((r): r is BatonRow => r !== undefined);
};

/** Is the work still waiting on this agent? Yes when the baton has not moved and the task is not parked on a question or a block someone else must answer. */
async function stillOnAgent(
  host: BatonHost,
  row: BatonRow,
  agentId: string,
): Promise<{ task: BatonTask; role: string } | undefined> {
  const task = await readTask(host, row.taskId);
  if (!task || (task as BatonTask & { blocked?: boolean }).blocked === true) return undefined;
  const holder = holderOf(task);
  if (!holder || signatureOf(task, holder) !== row.sig) return undefined;
  const effective = holder.who.kind === "agent" ? holder.who.id === agentId : task.takenBy === agentId;
  return effective ? { task, role: holder.role } : undefined;
}

/**
 * A woken agent's turn ended. If the baton did not move, that is a silent stop: say so once in the thread and wake the agent again. A failed turn is not nudged (it would fail the same way) but
 * starts the same clock; a turn a person stopped is theirs and starts nothing. Returns what it did, for the log and the tests.
 */
export async function onTurnEnded(
  ctx: Pick<EngineCtx, "db">,
  host: BatonHost,
  engine: TurnEngine,
  ev: TurnEnd,
): Promise<"nudged" | "waiting" | "stopped" | "moved" | "other"> {
  let result: "nudged" | "waiting" | "stopped" | "moved" | "other" = "other";
  const rows = rowsOfThread(ctx.db, ev.threadId);
  if (rows.length === 0 && ev.type !== "turn.cancelled" && !watched.has(ev.threadId)) {
    endedEarly.set(ev.threadId, ev);
    if (endedEarly.size > EARLY_KEPT) endedEarly.delete(endedEarly.keys().next().value!);
  }
  for (const row of rows) {
    if (!row.woken.includes(ev.agentId) || row.escalatedAt !== undefined) continue;
    const now = clockOf(host);
    if (ev.type === "turn.cancelled" && ev.reason !== "closing" && ev.reason !== "paused" && ev.reason !== OWN_THREAD) {
      saveBaton(ctx.db, { ...row, nudgedAt: row.nudgedAt ?? now, escalatedAt: now });
      result = "stopped";
      continue;
    }
    const on = await stillOnAgent(host, row, ev.agentId);
    if (!on) {
      result = "moved";
      continue;
    }
    // only the newest turn says why the work stands
    if (ev.type === "turn.failed" && ev.code) lastFailure.set(on.task.id, ev.code);
    else lastFailure.delete(on.task.id);
    // a helper's answer is its hand-in: it runs one turn and the chat that started it has the result. A turn that failed handed in nothing: it is not "finished" (it goes the way of any stopped agent, to a person, with the cause)
    if (on.task.workingNotes["worker.kind"] === "helper" && ev.type === "turn.completed") {
      await host.call("tasks.submit", { taskId: on.task.id, summary: "The helper finished." }).catch((e: unknown) =>
        host.log?.("a helper's task could not be handed in", {
          taskId: on.task.id,
          error: e instanceof Error ? e.message : String(e),
        }),
      );
      result = "moved";
      continue;
    }
    // after the lead was told, a new turn is a new start: it gets the whole wait again, up to LEAD_LIMIT_MS after the lead heard
    const next: BatonRow = { ...row, turnEndedAt: row.leadToldAt === undefined ? (row.turnEndedAt ?? now) : now };
    if (ev.type === "turn.failed" || row.nudgedAt !== undefined) {
      saveBaton(ctx.db, { ...next, nudgedAt: next.nudgedAt ?? now });
      result = "waiting";
      continue;
    }
    // a retry is a new turn: the person it acts for is asked again for a task a service made
    const nudgeAs = await stillAsker(host, on.task, row.asker);
    if (nudgeAs === undefined) {
      saveBaton(ctx.db, { ...next, nudgedAt: now });
      result = "waiting";
      continue;
    }
    saveBaton(ctx.db, { ...next, nudgedAt: now });
    try {
      await host.call("chat.post", {
        threadId: ev.threadId,
        body: `Your turn ended without handing the task on. Finish with exactly one baton call: ${finishOf(on.task, on.role)}.`,
        blocks: [{ type: "agent_note", v: 1, data: {} }],
        idempotencyKey: `baton-nudge:${row.taskId}:${row.sig}:${row.wokeAt}`,
      });
      engine.wake(ev.threadId, ev.agentId, { about: aboutTask(row.taskId, row.sig), from: nudgeAs, word: keptWord(ctx.db, row.taskId) });
      result = "nudged";
      crutchFired("job-not-moved");
    } catch (e) {
      host.log?.("the nudge on a task could not be sent", {
        taskId: row.taskId,
        error: e instanceof Error ? e.message : String(e),
      });
    }
  }
  return result;
}

/** How long after the lead heard of a stopped task a person hears of it at the latest, however often the agent was started again. */
const LEAD_LIMIT_MS = 24 * 60 * MINUTE;

/** The clock: a baton that has sat with an agent that stopped for nudgeMinutes goes to a person. Returns the tasks it escalated. */
export async function sweepBaton(
  ctx: Pick<EngineCtx, "db">,
  host: BatonHost,
  engine: TurnEngine | null,
): Promise<string[]> {
  ensureBaton(ctx.db);
  const out: string[] = [];
  const now = clockOf(host);
  for (const r of ctx.db.all(
    "SELECT task_id FROM engine_task_baton WHERE turn_ended_at IS NOT NULL AND escalated_at IS NULL",
  ) as Obj[]) {
    const row = batonRow(ctx.db, str(r["task_id"]));
    if (!row || row.turnEndedAt === undefined) continue;
    const task = await readTask(host, row.taskId);
    const holder = task ? holderOf(task) : null;
    if (
      !task ||
      !holder ||
      signatureOf(task, holder) !== row.sig ||
      (task as BatonTask & { blocked?: boolean }).blocked === true
    ) {
      if (!task || !holder) dropBaton(ctx.db, row.taskId);
      continue;
    }
    // each step gets the same wait: the agent, then the lead. New turns start the wait again, but not for ever
    const since = Math.max(row.turnEndedAt, row.leadToldAt ?? 0);
    const tooLong = row.leadToldAt !== undefined && now - row.leadToldAt >= LEAD_LIMIT_MS;
    if (!tooLong && now - since < nudgeMinutesOf(task) * MINUTE) continue;
    // an outside agent never ends a turn here: the first time its clock runs out it is reminded and its queue gets the task again; the second time a person gets it
    if (row.nudgedAt === undefined && row.woken.length > 0 && (await runsOutside(host, row.woken[0]!))) {
      // the person it was queued for must still hold, as at any other wake (pass 2)
      if ((await stillAsker(host, task, row.asker)) === undefined) {
        note(ctx.db, row, "reminded", now);
        continue;
      }
      try {
        await host.call("chat.post", {
          threadId: row.threadId,
          body: `Still waiting on this. Finish with exactly one call: ${finishOf(task, holder.role)}.`,
          blocks: [{ type: "agent_note", v: 1, data: {} }],
          idempotencyKey: `baton-nudge:${row.taskId}:${row.sig}:${row.wokeAt}`,
        });
        for (const agentId of row.woken)
          await host
            .call("agents.outside.enqueue", {
              agentId,
              kind: "task",
              threadId: row.threadId,
              taskId: task.id,
              asker: row.asker,
              title: task.title,
              text: `Still waiting: ${task.title}`,
            })
            .catch(() => null);
      } catch (e) {
        host.log?.("the nudge on an outside agent's task could not be sent", {
          taskId: row.taskId,
          error: e instanceof Error ? e.message : String(e),
        });
      }
      note(ctx.db, row, "reminded", now);
      continue;
    }
    // an agent still working on it, or parked on an approval, is not stopped
    try {
      if (
        engine &&
        row.threadId &&
        engine
          .turns(row.threadId)
          .some((t) => (t.state === "running" || t.state === "waiting") && row.woken.includes(t.agentId))
      )
        continue;
    } catch {
      /* a thread this host does not hold */
    }
    if (row.leadToldAt === undefined && !onlyAPerson(task.id) && (await tellLead(host, task, row, now))) {
      note(ctx.db, row, "lead_told_at", now);
      continue;
    }
    if (await escalate(ctx, host, task, row)) out.push(task.id);
  }
  return out;
}

/** True when the last turn failed for something no lead can repair: a sign-in, an account, a license. */
function onlyAPerson(taskId: string): boolean {
  const code = lastFailure.get(taskId);
  return code !== undefined && failureWhy(code)?.cause === "person";
}

/** Work held by an agent goes to the chat's lead before any person (DESIGN-AGENTS-2.0 part 5). False when nobody else leads, or the step names who to tell: then the person hears now. */
async function tellLead(host: BatonHost, t: BatonTask, row: BatonRow, now: number): Promise<boolean> {
  const agentId = t.takenBy ?? row.woken[0];
  if (!row.threadId || !agentId || t.workingNotes["baton.escalate_to"] !== undefined) return false;
  const personId = await stillAsker(host, t, row.asker);
  if (personId === undefined) return false;
  try {
    const name = ((await host.call("agents.get", { agentId }, personId).catch(() => null)) as { agent?: { name?: string } } | null)
      ?.agent?.name;
    // the chat the task came from first: that is where its lead is. The task's own chat after it
    const origin = t.source?.kind === "chat" ? t.source.id : t.workingNotes["thread.origin"];
    for (const threadId of new Set([origin, row.threadId])) {
      if (!threadId) continue;
      try {
        const r = (await host.call("chat.waiting_line", {
          threadId,
          agentId,
          // in another chat than the task own, "this task" would not say which: it is named with the agent
          name: (name ?? "An agent") + (threadId === row.threadId ? "" : `, working on "${t.title.slice(0, 80)}",`),
          personId,
          minutes: Math.max(1, Math.round((now - row.turnEndedAt!) / MINUTE)),
          key: `baton:${t.id}:${row.sig}:${row.wokeAt}`,
          stopped: true,
        })) as { told?: boolean } | null;
        if (r?.told === true) return true;
      } catch (e) {
        host.log?.("the lead could not be told of a stopped task in this chat", {
          taskId: t.id,
          threadId,
          error: e instanceof Error ? e.message : String(e),
        });
      }
    }
  } catch (e) {
    host.log?.("the lead could not be told of a stopped task, so a person hears of it", {
      taskId: t.id,
      error: e instanceof Error ? e.message : String(e),
    });
  }
  return false;
}

/** Why the agent stopped and what repairs it, when its last turn failed for a cause Vyre has words for; else nothing, for the title says that it stopped. */
function stoppedWhy(taskId: string): string | undefined {
  const code = lastFailure.get(taskId);
  const why = code ? failureWhy(code) : undefined;
  return why && why.cause !== "other" ? [why.what, why.fix].filter(Boolean).join(" ") : undefined;
}

/** The agent that stopped, by the name the reader of the card sees. A group that was offered the work, or an agent the reader may not see, has none. */
async function stoppedName(host: BatonHost, row: BatonRow, reader: string | undefined): Promise<string> {
  const [agentId, ...others] = row.woken;
  if (!agentId || others.length > 0 || reader === undefined) return "An agent";
  const got = (await host.call("agents.get", { agentId }, reader).catch(() => null)) as { agent?: { name?: string } } | null;
  return got?.agent?.name || "An agent";
}

/** A person task in Needs you for work an agent stopped on. Start again wakes the agent, through the same path as any finished question; Leave it wakes nobody (onTaskEvent). */
async function escalate(
  ctx: Pick<EngineCtx, "db">,
  host: BatonHost,
  task: BatonTask,
  row: BatonRow,
): Promise<boolean> {
  let to: Who | undefined;
  try {
    const named = JSON.parse(task.workingNotes["baton.escalate_to"] ?? "null") as Who | null;
    if (named && typeof named.id === "string" && typeof named.kind === "string") to = named;
  } catch {
    /* the asker */
  }
  const asker = serviceMade(task) ? (await askerFor(host, task)).asker : (row.asker ?? (await askerOf(host, task)));
  if (!to && asker) to = { kind: "person", id: asker };
  if (!to) {
    host.log?.("a stopped agent task has nobody to escalate to", { taskId: task.id });
    // a task a service made whose person no longer holds: it says so on its page, so someone can start it (pass 2)
    if (serviceMade(task))
      await writeWaiting(
        host,
        task,
        (await askerFor(host, task)).line ?? (task.source?.kind === "run" ? WAITING_LINE : WAITING_LINE_OTHER),
      );
    return false;
  }
  const why = stoppedWhy(task.id);
  const minutes = Math.max(nudgeMinutesOf(task), Math.round((clockOf(host) - (row.turnEndedAt ?? clockOf(host))) / MINUTE));
  try {
    await host.call("tasks.create", {
      kind: "unblock",
      title: `${await stoppedName(host, row, to.kind === "person" ? to.id : asker)} stopped before "${task.title}" was finished.`,
      ...(why ? { summary: why } : {}),
      actions: [
        { key: "resolved", label: TERMS.startAgain.screen, note: "optional" },
        { key: "cannot", label: TERMS.leave.screen, note: "optional" },
      ],
      // the card opens this chat and says when it stopped, against the reader's own day
      notes: { ...(row.threadId ? { thread: row.threadId } : {}), "baton.stopped_at": String(row.turnEndedAt ?? clockOf(host)) },
      assigned: to,
      parentTaskId: task.id,
      ...(task.recordId ? { recordId: task.recordId } : {}),
      idempotencyKey: `baton-escalate:${task.id}:${row.sig}:${row.wokeAt}`,
    });
  } catch (e) {
    host.log?.("a stopped agent task could not be escalated", {
      taskId: task.id,
      error: e instanceof Error ? e.message : String(e),
    });
    return false;
  }
  note(ctx.db, row, "escalated_at", clockOf(host));
  if (row.threadId)
    await host
      .call("chat.post", {
        threadId: row.threadId,
        body: `No hand-over after ${minutes} minutes, so this went to a person.`,
        idempotencyKey: `baton-escalated:${task.id}:${row.sig}:${row.wokeAt}`,
      })
      .catch(() => undefined);
  return true;
}
