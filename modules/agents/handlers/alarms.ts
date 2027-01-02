// Starting a routine because something happened: the guards every watcher passes, the alarms for mail arriving and a server check going down, and the watchers on news (a file, a record, a task).
import { maySeeNews, thingOf } from "../../../lib/happenings.ts";
import { skipForLicense } from "../../../lib/license-skip.ts";
import { isRecordNews, namedThings, newsMatches } from "../../../lib/routine-news.ts";
import { happeningRef, watchOf, type Watch } from "../../../lib/watch-ref.ts";
import { hasLostAgent, isAway, makeItems, stopLost } from "../routine-handed.ts";
import { agentBy, call, ensure, noteRoutineRun, routineBy } from "../projections.ts";
import type { AgentRec, AgentsCtx, RoutineRec } from "../projections.ts";

/** An alarm starts at most this often: anybody can send mail, and a check can go down and up all night, and each run costs money. */
export const ALARM_GAP_MS = 5 * 60_000;

type Row = Record<string, unknown>;
const str = (v: unknown): string => String(v ?? "");

/** May this person see what the alarm listens to? Asked at saving and again each time it fires. A server that cannot ask refuses. */
export async function maySeeSource(ctx: AgentsCtx, person: string, w: Watch): Promise<boolean> {
  // news is asked again about the thing itself when it arrives: here only what the watch names, so a wrong id is said at once
  if (w.on === "happening") return ctx.mayAll !== undefined && namedThings(w.where).every((t) => mayOpenThing(ctx, person, t));
  if (w.on === "mail") return ctx.mailboxSees !== undefined && (await ctx.mailboxSees(person, String(w.mailboxId)));
  return ctx.healthSees !== undefined && (await ctx.healthSees(person, w.check));
}

function mayOpenThing(ctx: AgentsCtx, person: string, thing: { type: string; id: string }): boolean {
  try {
    if (!ctx.mayAll?.([person], { perm: null, level: "view" }, thing)) return false;
    return (thing.type !== "thread" && thing.type !== "channel") || ctx.readsChat?.([person], thing) === true;
  } catch {
    return false;
  }
}

/** The routine and its agent, when it may start now for its owner. */
export async function readyToRun(ctx: AgentsCtx, routineId: string): Promise<{ r: RoutineRec; agent: AgentRec } | null> {
  const r = routineBy(ctx.db, routineId);
  const agent = r ? agentBy(ctx.db, r.agentId) : null;
  if (!r || !agent || !r.enabled || agent.paused) return null;
  if (await isAway(ctx, r.ownerId)) return null;
  if (await hasLostAgent(ctx, r)) {
    await stopLost(ctx, r);
    await makeItems(ctx);
    return null;
  }
  return { r, agent };
}

/** Start the run under its owner and say so. `key` makes one run of one happening, however often the event is read. */
export async function startFired(
  ctx: AgentsCtx,
  { r, agent }: { r: RoutineRec; agent: AgentRec },
  key: string,
  requestedBy: string,
  run: { threadId?: string; trigger: Record<string, string> },
): Promise<string | null> {
  if (await skipForLicense(ctx, r.ownerId)) return null;
  const started = await call<{ runId: string }>(
    ctx,
    "runs.start",
    { idempotencyKey: key, kind: "routine", name: r.title, owner: r.ownerId, ...run },
    { idempotencyKey: key },
  );
  ctx.db.run("UPDATE agents_routine SET lastRunAt = ?, updatedAt = ? WHERE id = ?", ctx.now(), ctx.now(), r.id);
  noteRoutineRun(ctx.db, r.id, started.runId, ctx.now());
  ctx.emit("agent.routine_run_started", agent.id, {
    agentId: agent.id,
    routineId: r.id,
    runId: started.runId,
    ownerId: r.ownerId,
    requestedBy,
  });
  return started.runId;
}

type Happening =
  | { name: "mail.received"; payload: { mailboxId: string; messageId: string; auto?: boolean } }
  | { name: "health.changed"; id: string; payload: { key: string; to: string } };

/** Mail arrived, or a check went down. The run is told which message or which check and nothing of what either says: the agent reads it itself, with its own rights, and the read marks its chat like any other. */
export async function onAlarm(ctx: AgentsCtx, event: Happening): Promise<string[]> {
  ensure(ctx.db);
  let refs: string[];
  let happened: string;
  let trigger: Record<string, string>;
  if (event.name === "mail.received") {
    // machine-made mail is never answered by itself: two machines answering each other do not stop
    if (event.payload.auto) return [];
    const { mailboxId, messageId } = event.payload;
    refs = [mailboxId];
    happened = messageId;
    trigger = { mailboxId, mailId: messageId };
  } else {
    if (event.payload.to !== "down") return [];
    const { key } = event.payload;
    refs = [`health:${key}`, "health:"];
    happened = event.id;
    trigger = { check: key };
  }
  const fired: string[] = [];
  const rows = ctx.db.all(
    `SELECT w.routineId, w.channelId, r.lastRunAt FROM agents_routine_watch w JOIN agents_routine r ON r.id = w.routineId WHERE w.channelId IN (${refs.map(() => "?").join(",")})`,
    ...refs,
  ) as Row[];
  for (const w of rows) {
    if (typeof w["lastRunAt"] === "number" && ctx.now() - w["lastRunAt"] < ALARM_GAP_MS) continue;
    const ready = await readyToRun(ctx, str(w["routineId"]));
    if (!ready || !(await maySeeSource(ctx, ready.r.ownerId, watchOf(str(w["channelId"]))))) continue;
    const runId = await startFired(ctx, ready, `alarm:${ready.r.id}:${happened}`, `alarm:${happened}`, { trigger });
    if (runId) fired.push(runId);
  }
  return fired;
}

interface News {
  id: string;
  name: string;
  payload: Record<string, unknown>;
  /** a step of a Run made it: an automation's or a routine's own work */
  runId?: string;
  /** an agent made it in a chat where a routine or an automation set it to work (host/src/daemon/consumers.ts) */
  byRoutine?: boolean;
  byAgent?: { agentId?: string };
  outsider?: boolean;
}

/** May this person be told of it, now? A record by its own field rule; anything else by what it is about. Nothing says no more than that it is not theirs. */
async function mayHear(ctx: AgentsCtx, person: string, event: News): Promise<boolean> {
  if (!isRecordNews(event.name)) return maySeeNews(ctx, person, event.name, event.payload);
  const { type, recordId } = event.payload;
  if (!ctx.recordFieldGate || typeof type !== "string" || typeof recordId !== "string") return false;
  const gate = await ctx.recordFieldGate(person, type, recordId, { deleted: event.name === "record.deleted" }).catch(() => null);
  // the access does not know a record made this moment: the event is read again
  if (gate === "later") throw new Error("The access to a record is not known yet.");
  return gate !== null;
}

/**
 * Something happened that a watcher waits for. The run is told what it is about by id and nothing it says: the agent reads it itself, with its own rights.
 * Nothing that a routine or an automation did starts one, nor what the watching agent did itself: two of them could wake each other for ever, and each run costs money.
 */
export async function onNews(ctx: AgentsCtx, event: News): Promise<string[]> {
  ensure(ctx.db);
  if (event.runId !== undefined || event.byRoutine === true || event.outsider === true || event.payload["quiet"] === true) return [];
  const prefix = happeningRef(event.name);
  const rows = ctx.db.all(
    "SELECT w.routineId, w.channelId, r.lastRunAt FROM agents_routine_watch w JOIN agents_routine r ON r.id = w.routineId WHERE substr(w.channelId, 1, ?) = ?",
    prefix.length,
    prefix,
  ) as Row[];
  const fired: string[] = [];
  for (const w of rows) {
    if (typeof w["lastRunAt"] === "number" && ctx.now() - w["lastRunAt"] < ALARM_GAP_MS) continue;
    if (!newsMatches(event.name, watchOf(str(w["channelId"])).where, event.payload)) continue;
    const ready = await readyToRun(ctx, str(w["routineId"]));
    // a meeting the agent booked itself is its own work too, however long before it starts
    if (!ready || event.byAgent?.agentId === ready.r.agentId || event.payload["bookedByAgentId"] === ready.r.agentId) continue;
    if (!(await mayHear(ctx, ready.r.ownerId, event))) continue;
    const thing = isRecordNews(event.name) ? { type: "record", id: str(event.payload["recordId"]) } : thingOf(event.name, event.payload)!;
    const runId = await startFired(ctx, ready, `alarm:${ready.r.id}:${event.id}`, `alarm:${event.id}`, {
      trigger: { event: event.name, thingType: thing.type, thingId: thing.id, ...(isRecordNews(event.name) ? { recordType: str(event.payload["type"]) } : {}) },
    });
    if (runId) fired.push(runId);
  }
  return fired;
}
