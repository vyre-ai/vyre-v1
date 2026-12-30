// Starting a routine because something happened: the guards every watcher passes, and the alarms for mail arriving and a server check going down.
import { skipForLicense } from "../../../lib/license-skip.ts";
import { watchOf, type Watch } from "../../../lib/watch-ref.ts";
import { hasLostAgent, isAway, makeItems, stopLost } from "../routine-handed.ts";
import { agentBy, call, ensure, noteRoutineRun, routineBy } from "../projections.ts";
import type { AgentRec, AgentsCtx, RoutineRec } from "../projections.ts";

/** An alarm starts at most this often: anybody can send mail, and a check can go down and up all night, and each run costs money. */
export const ALARM_GAP_MS = 5 * 60_000;

type Row = Record<string, unknown>;
const str = (v: unknown): string => String(v ?? "");

/** May this person see what the alarm listens to? Asked at saving and again each time it fires. A server that cannot ask refuses. */
export async function maySeeSource(ctx: AgentsCtx, person: string, w: Watch): Promise<boolean> {
  if (w.on === "mail") return ctx.mailboxSees !== undefined && (await ctx.mailboxSees(person, String(w.mailboxId)));
  return ctx.healthSees !== undefined && (await ctx.healthSees(person, w.check));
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
