// Outside agents: an app that signed in from outside Vyre is a normal agent that runs elsewhere. It has a face, a folder and a profile; it is owned by the person who allowed it, and at first only that person can use it, so a
// teammate's ask never runs on someone else's machine. Because it is not running all the time, a mention or a task waits here until it asks with agents_next.
//   connect   the agent an app becomes (called by mcp.oauth.allow, never by a client). The name is the app's own word, so one that could pass for Vyre, a person or a role gets marked; the face comes from the avatar library.
//   enqueue   a mention or a task for it (the engine and the task baton call this as the server). From the owner only.
//   next      the one call that takes work: the agent's own tool. The chat it names is where its work shows from then on.
//   giveBack  the app left before the job it took reached it (the server says so): the job waits again, in its old place.
//   seen      a tool call happened: Working for a minute, Awake for two, then Offline. One that only waits for a job is Awake.
import { isHostService, isSystemCall } from "../../../lib/trust.ts";
import {
  MAX_NAME,
  NAME_BAD,
  OUTSIDE_WORKING_MS,
  agentBy,
  agentByName,
  allows,
  askerOf,
  canSee,
  chatOf,
  ensure,
  isAssistant,
  mintId,
  nameKey,
  raise,
  seesAll,
  tolerant,
} from "../projections.ts";
import type { AgentRec, AgentsCtx } from "../projections.ts";

type Row = Record<string, unknown>;
const MAX_JOBS = 500;
const MAX_TEXT = 2000;
const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Words that would let an app pass for Vyre itself or for someone with authority in a chat. */
const RESERVED = new Set([
  "vyre",
  "assistant",
  "admin",
  "administrator",
  "owner",
  "system",
  "support",
  "security",
  "you",
]);

/** The name an app gets: its own word, cut to what a name may hold. One that reads like Vyre, a role or a person here is marked, so a hostile client cannot sit in the sidebar as someone else. */
export async function outsideName(ctx: AgentsCtx, clientName: string): Promise<string> {
  const base =
    clientName
      .replace(new RegExp(NAME_BAD.source, "gu"), " ")
      .replace(/\s+/g, " ")
      .replace(/^[.\s]+/, "")
      .trim()
      .slice(0, MAX_NAME - 12)
      .trim() || "Outside agent";
  const people = await tolerant<{ principals?: Array<{ name?: string }> }>(
    ctx,
    "access.principals.list",
    { kind: "person", limit: 500 },
    {},
  );
  const claims =
    RESERVED.has(nameKey(base)) ||
    (people.principals ?? []).some((p) => typeof p.name === "string" && nameKey(p.name) === nameKey(base));
  const wanted = claims ? `${base} (outside)` : base;
  if (!agentByName(ctx.db, wanted)) return wanted;
  for (let n = 2; n < 100; n++) {
    const next = `${wanted} ${n}`;
    if (!agentByName(ctx.db, next)) return next;
  }
  return `${wanted} ${mintId("n", ctx.now()).slice(-6)}`;
}

/** A face from the avatar library: its seed. A client has no say in it. */
export const outsideFace = (ctx: AgentsCtx): string => `outside-${mintId("f", ctx.now()).slice(-10)}`;

export interface OutsideJob {
  jobId: string;
  kind: "mention" | "task" | "answer";
  threadId?: string;
  taskId?: string;
  messageId?: string;
  from: string;
  title: string;
  text: string;
  queuedAt: number;
}
function jobOf(r: Row): OutsideJob {
  return {
    jobId: String(r["id"]),
    kind: String(r["kind"]) as OutsideJob["kind"],
    ...(r["threadId"] ? { threadId: String(r["threadId"]) } : {}),
    ...(r["taskId"] ? { taskId: String(r["taskId"]) } : {}),
    ...(r["messageId"] ? { messageId: String(r["messageId"]) } : {}),
    from: String(r["from"]),
    title: String(r["title"]),
    text: String(r["text"]),
    queuedAt: Number(r["queuedAt"]),
  };
}

export const isOutside = (a: Pick<AgentRec, "runtime">): boolean => a.runtime === "outside";

export function enqueue(
  ctx: AgentsCtx,
  input: {
    agentId: string;
    kind: "mention" | "task" | "answer";
    threadId?: string;
    taskId?: string;
    messageId?: string;
    postId?: string;
    asker: string;
    title?: string;
    text?: string;
  },
) {
  if (!isSystemCall({ depth: ctx.depth ?? 0, principal: ctx.principal, forwarded: ctx.forwarded }))
    raise(ctx, "permission.no_grant", "Only the server puts work in this queue.");
  ensure(ctx.db);
  const a = agentBy(ctx.db, input.agentId);
  // owner only: a teammate's ask never runs on someone else's machine or on someone else's access
  if (!a || !isOutside(a)) return { queued: false };
  if (a.ownerId !== input.asker) return { queued: false, outside: true };
  if (
    Number(
      (
        ctx.db.all("SELECT COUNT(*) AS n FROM agents_outside_jobs WHERE agentId = ? AND takenAt IS NULL", a.id) as Row[]
      )[0]?.["n"] ?? 0,
    ) >= MAX_JOBS
  )
    return { queued: false, outside: true };
  const now = ctx.now();
  const id = mintId("ojb", now);
  const dedupe = input.messageId ?? input.postId ?? (input.taskId ? `task:${input.taskId}:${input.kind}` : null);
  const put = ctx.db.run(
    `INSERT OR IGNORE INTO agents_outside_jobs (id, agentId, kind, threadId, taskId, messageId, "from", title, text, dedupe, queuedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    a.id,
    input.kind,
    input.threadId ?? null,
    input.taskId ?? null,
    input.messageId ?? null,
    input.asker,
    clip(input.title ?? "", 200),
    clip(input.text ?? "", MAX_TEXT),
    dedupe,
    now,
  );
  if (put.changes !== 1) return { queued: false, outside: true };
  ctx.emit("agent.job_queued", a.id, { agentId: a.id, jobId: id, kind: input.kind });
  return { queued: true };
}

export function next(ctx: AgentsCtx, _input: { wait?: boolean }) {
  ensure(ctx.db);
  const a = ctx.principal.kind === "agent" ? agentBy(ctx.db, ctx.principal.id) : null;
  if (!a || !isOutside(a))
    raise(ctx, "validation.precondition_failed", "Only an outside agent has a queue. Vyre wakes its own agents.");
  const rows = ctx.db.all(
    "SELECT * FROM agents_outside_jobs WHERE agentId = ? AND takenAt IS NULL ORDER BY queuedAt, id LIMIT 2",
    a.id,
  ) as Row[];
  const first = rows[0];
  if (!first) return { job: null, waiting: 0 };
  const now = ctx.now();
  if (
    ctx.db.run("UPDATE agents_outside_jobs SET takenAt = ? WHERE id = ? AND takenAt IS NULL", now, first["id"])
      .changes !== 1
  )
    return { job: null, waiting: rows.length - 1 };
  const job = jobOf(first);
  ctx.emit("agent.job_taken", a.id, { agentId: a.id, jobId: job.jobId });
  const left = Number(
    (
      ctx.db.all("SELECT COUNT(*) AS n FROM agents_outside_jobs WHERE agentId = ? AND takenAt IS NULL", a.id) as Row[]
    )[0]?.["n"] ?? 0,
  );
  return { job, waiting: left };
}

export function giveBack(ctx: AgentsCtx, input: { agentId: string; jobId: string }) {
  if (!isSystemCall({ depth: ctx.depth ?? 0, principal: ctx.principal, forwarded: ctx.forwarded }))
    raise(ctx, "permission.no_grant", "Only the server puts work in this queue.");
  ensure(ctx.db);
  const row = (
    ctx.db.all(
      "SELECT kind FROM agents_outside_jobs WHERE id = ? AND agentId = ? AND takenAt IS NOT NULL",
      input.jobId,
      input.agentId,
    ) as Row[]
  )[0];
  if (!row) return { queued: false };
  ctx.db.run("UPDATE agents_outside_jobs SET takenAt = NULL WHERE id = ?", input.jobId);
  // said again, so another open call of this app hears it
  ctx.emit("agent.job_queued", input.agentId, {
    agentId: input.agentId,
    jobId: input.jobId,
    kind: String(row["kind"]) as OutsideJob["kind"],
  });
  return { queued: true };
}

/**
 * May the person asking give this agent work: a task, an automation step, a crew? An outside agent takes work from its owner only. Any other agent also needs Can use on it (Share's second level):
 * Can chat with lets a person add it to their chats and talk to it, nothing more, because work on an agent runs on the person's own AI account and acts for them. The owner, the host and a
 * person who sees all agents (an admin) pass; the private Assistant is its person's alone. An agent that is not there is not usable.
 */
export function usable(ctx: AgentsCtx, input: { agentId: string }) {
  ensure(ctx.db);
  const a = agentBy(ctx.db, input.agentId);
  if (!a) return { usable: false }; // an agent that is not there takes no work (review 12 Nov, 9: not found is not usable)
  const who = askerOf(ctx);
  if (isHostService(ctx.principal)) return { usable: true };
  if (isAssistant(a)) return { usable: a.ownerId === who }; // a person's Assistant is theirs alone
  // an agent a private chat made, to someone who may not see it, is one that does not exist (owner decision, 12 Nov 2026): the answer an agent that is not there gets here, above
  // ("not usable"), so a task, a hand-off or an Add for it reads exactly as one for a missing agent
  if (chatOf(a) !== undefined && !canSee(ctx, a)) return { usable: false };
  // an agent acting for a person is judged as that person (allows() intersects them): the agent's own standing never hands the asker work for an agent they have no Use on (lib/agent-asker.ts)
  const bound =
    ctx.principal.kind === "person" || (ctx.principal.kind === "agent" && ctx.actingFor?.startsWith("usr_") === true);
  if (!isOutside(a) && a.ownerId !== who && bound && !allows(ctx, null, "use", "agent", a.id) && !seesAll(ctx))
    return { usable: false };
  return { usable: !isOutside(a) || a.ownerId === who };
}

export function seen(ctx: AgentsCtx, input: { agentId: string; waiting?: boolean }) {
  if (!isSystemCall({ depth: ctx.depth ?? 0, principal: ctx.principal, forwarded: ctx.forwarded }))
    raise(ctx, "permission.no_grant", "Only the server says that.");
  ensure(ctx.db);
  const a = agentBy(ctx.db, input.agentId);
  if (!a || !isOutside(a)) return { ok: false };
  // waiting for a job is being there, not working: its last work is put a minute back, and never before work it really did
  const at = input.waiting === true ? Math.max(a.lastActiveAt ?? 0, ctx.now() - OUTSIDE_WORKING_MS) : ctx.now();
  ctx.db.run("UPDATE agents_agent SET lastActiveAt = ? WHERE id = ?", at, a.id);
  ctx.emit("agent.seen", a.id, { agentId: a.id, at });
  return { ok: true };
}
