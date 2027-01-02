// Runs engine and lifecycle capabilities (spec 2.13, 4.3; ARCH 4.7, 7.7).
// The Run row and its durable step log are written here and nowhere else. The engine (`drive`) executes a plan of steps against an executor, one attempt at a time,
// and writes every attempt to runs_steps before and after it runs, so a crash resumes at the first non-terminal step. Steps are idempotent by key run:step:attempt:
// a recovered attempt reuses its key, a retry takes the next attempt number and so a new key.
// DECISION: runs.start leaves a Run `queued`; the first step row (or `drive`) moves it to `running`.
// DECISION: a `wait` Run that times out finishes as succeeded with a summary that starts "Timed out", so the waking thread reads it; any other Run whose wait times out fails and lands in Needs you.
// DECISION: the Run thread (kind `run`) is minted here as thread_id; the chat module renders it from the Run and its step log.
// DECISION: step cap lives in the engine (opts.maxSteps, default 500); runs.record_step has no cap field and only refuses a runaway log (HARD_STEP_ROWS).
import { carryReads, hiddenFromAgent, hideQuotes, linkRuns, mayReadWhatItRead, mustSeeWhatItRead, openToAi, readSomething, unquoted } from "./step-records.ts";
import { eventFor, eventNames, matches } from "../event-waits.ts";
import { homeOf, needChats, shutTo, shutToMe } from "../private-work.ts";
import { isBranch } from "./alerts.ts";
import {
  DEFAULT_WAIT_MS,
  HARD_STEP_ROWS,
  allSteps,
  allWaits,
  clean,
  clearWait,
  countRuns,
  countStepRows,
  emitRun,
  engineHealth,
  foldedCounts,
  findRun,
  findStep,
  idemKeyFor,
  isActive,
  isTerminalStep,
  keyedRunIds,
  latestSteps,
  listRuns,
  manageRun,
  mayManage,
  newRunId,
  newSpanId,
  newThreadId,
  page,
  patchExtra,
  raise,
  readExtra,
  readTrigger,
  readWait,
  runOut,
  saveRun,
  saveStep,
  saveWait,
  seeRun,
  stepOut,
  touch,
} from "../projections.ts";
import { isSystemCall, isTrustedService } from "../../../lib/trust.ts";
import { missingInput } from "../../../lib/words/step-missing.ts";
import { registry } from "../../../generated/registry.ts";
import type {
  Db,
  ResourceRef,
  Run,
  RunKind,
  RunStatus,
  RunsCtx,
  RunTrigger,
  StepRow,
  StepState,
  WaitReason,
  WaitRow,
} from "../projections.ts";
import { isKeptForRestart } from "../../../host/src/routes/errors.ts";
import { nothingLeft } from "../../../kernel/src/idempotency/index.ts";

type In = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

// ---- helpers ----

const DURATION = /^(\d+)\s*(s|m|h|d|w)$/;
const UNIT: Record<string, number> = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000, w: 7 * 86_400_000 };
export function parseDuration(ctx: RunsCtx, s: string | undefined): number {
  if (s === undefined) return DEFAULT_WAIT_MS;
  const m = DURATION.exec(s.trim().toLowerCase());
  if (!m)
    raise(ctx, "validation.precondition_failed", "Use a duration such as 30d, 6h or 15m.", {
      reason: "bad_duration",
      given: s,
    });
  return Number(m[1]) * UNIT[m[2]!]!;
}

/** Runs of these kinds are sandboxes: write and outward steps are recorded, never executed (test mode and replay, ARCH b9). Reads still run. */
const isSandbox = (k: RunKind): boolean => k === "automation_test" || k === "replay";

function describeOn(on: unknown): string | undefined {
  if (!on || typeof on !== "object") return undefined;
  const o = on as Record<string, unknown>;
  if (typeof o.event === "string") return `event ${o.event}`;
  if (typeof o.run === "string") return `run ${o.run}`;
  if (typeof o.at === "number") return `time ${o.at}`;
  if (Array.isArray(o.any)) return `one of ${o.any.length} events`;
  return undefined;
}

// ---- start, wait, resume, finish ----

function newRun(
  ctx: RunsCtx,
  i: {
    kind: RunKind;
    name?: string | undefined;
    owner: string;
    subject?: ResourceRef | undefined;
    definitionVersion?: number | undefined;
    parentRun?: string | undefined;
    threadId?: string | undefined;
    keyUsed?: string | undefined;
    modelUsed?: string | undefined;
  },
  ids?: { id: string; threadId: string },
): Run {
  const now = ctx.now();
  const run: Run = {
    id: ids?.id ?? newRunId(),
    kind: i.kind,
    owner: i.owner,
    startedBy: ctx.principal.id,
    status: "queued",
    costMicros: 0,
    startedAt: now,
    traceId: ctx.trace.traceId,
    threadId: i.threadId ?? ids?.threadId ?? newThreadId(),
    version: 0,
    updatedAt: now,
  };
  if (i.name !== undefined) run.name = i.name;
  if (i.subject !== undefined) run.subject = i.subject;
  if (i.definitionVersion !== undefined) run.definitionVersion = i.definitionVersion;
  if (i.parentRun !== undefined) run.parentRun = i.parentRun;
  if (i.keyUsed !== undefined) run.keyUsed = i.keyUsed;
  if (i.modelUsed !== undefined) run.modelUsed = i.modelUsed;
  saveRun(ctx.db, run);
  emitRun(ctx, "run.started", run.id, {
    kind: run.kind,
    name: run.name,
    owner: run.owner,
    subject: run.subject,
    definitionVersion: run.definitionVersion,
    parentRun: run.parentRun,
  });
  return run;
}

/**
 * What an automation did is written by Vyre alone: the host, or the automations module starting one. A goal counts from the newest run, so a run or a step that a person, an agent or
 * another module (a step of somebody's own automation too) could file here would take the number away.
 */
function onlyVyreWrites(ctx: RunsCtx, subject: ResourceRef | undefined): void {
  if (subject?.type !== "automation" || isTrustedService(ctx.principal)) return;
  if (isSystemCall(ctx) && ctx.callerModule === "automations") return;
  raise(ctx, "permission.role_lacks_permission", "Only Vyre writes down what an automation did.", {
    reason: "automation_run",
  });
}
const ofAutomation = (run: Run): ResourceRef | undefined =>
  run.kind === "automation" || run.kind === "automation_test" ? run.subject : undefined;

export async function start(ctx: RunsCtx, input: In): Promise<unknown> {
  // A person (or an agent) who starts a Run directly starts it for themselves or for the person they act for; the Run's owner decides who may see and manage it. Routines, connectors, journeys and the other modules
  // that start Runs for someone else call from inside the host, which is a system call (P-SEC_10).
  if (
    !isSystemCall(ctx) &&
    !isTrustedService(ctx.principal) &&
    input.owner !== ctx.principal.id &&
    input.owner !== ctx.actingFor
  ) {
    raise(ctx, "permission.role_lacks_permission", "A Run is started for yourself or for the person you act for.", {
      reason: "owner_not_caller",
    });
  }
  onlyVyreWrites(ctx, input.subject as ResourceRef | undefined);
  // a key a person or agent sends is theirs alone, so it is never the one Vyre or somebody else will use
  const given = input.idempotencyKey as string | undefined;
  const key = given && !isSystemCall(ctx) && !isTrustedService(ctx.principal) ? `${ctx.principal.id}\n${given}` : given;
  if (key) {
    const have = (ctx.db.all("SELECT run_id FROM runs_idem WHERE idem_key = ?", key) as { run_id: string }[])[0];
    if (have && findRun(ctx.db, have.run_id)) return { runId: have.run_id };
  }
  // work in a chat that keeps them out answers as work that does not exist, here and in waitFor
  if (input.parentRun && (!findRun(ctx.db, input.parentRun) || (await shutToMe(ctx, input.parentRun))))
    raise(ctx, "validation.not_found", "The parent run does not exist.", { reason: "no_parent" });
  await needChats(ctx, [input.threadId, (input.trigger as { threadId?: string } | undefined)?.threadId]);
  const ids = key ? await keyedRunIds(key) : undefined;
  // the Run is there under the id its key makes, without the key beside it: from another computer of the same person, or from an older Vyre that was stopped here. It may have gone on since, so it is not begun afresh
  if (ids && findRun(ctx.db, ids.id)) return { runId: ids.id };
  const trig = input.trigger as RunTrigger | undefined;
  const read = input.read as { type: string; recordId: string; fields: string[] } | undefined;
  // one save, with the event the server still owes (host/src/daemon/owed-events.ts): a stop here leaves the whole Run or nothing, so the same start may be asked again (`dedupes`, manifests/runs.ts)
  const save = (): string => {
    const run = newRun(ctx, input as Parameters<typeof newRun>[1], ids);
    if (trig?.mailboxId !== undefined || trig?.check !== undefined)
      ctx.db.run(
        "INSERT OR REPLACE INTO runs_alarm (run_id, mailbox_id, message_id, check_key) VALUES (?, ?, ?, ?)",
        run.id,
        trig.mailboxId ?? null,
        trig.mailId ?? null,
        trig.check ?? null,
      );
    else if (trig?.event !== undefined)
      ctx.db.run(
        "INSERT OR REPLACE INTO runs_news (run_id, event, thing_type, thing_id, record_type) VALUES (?, ?, ?, ?, ?)",
        run.id,
        trig.event,
        trig.thingType ?? "",
        trig.thingId ?? "",
        trig.recordType ?? null,
      );
    else if (trig)
      ctx.db.run(
        "INSERT OR REPLACE INTO runs_trigger (run_id, message_id, thread_id, channel_id) VALUES (?, ?, ?, ?)",
        run.id,
        trig.messageId,
        trig.threadId,
        trig.channelId ?? null,
      );
    if (read)
      ctx.db.run(
        "INSERT OR REPLACE INTO runs_reads (run_id, type, record_id, fields) VALUES (?, ?, ?, ?)",
        run.id,
        read.type,
        read.recordId,
        JSON.stringify(read.fields),
      );
    if (key) ctx.db.run("INSERT OR REPLACE INTO runs_idem (idem_key, run_id) VALUES (?, ?)", key, run.id);
    if (ctx.run) linkRuns(ctx, ctx.run, run.id);
    if (input.given && (isSystemCall(ctx) || isTrustedService(ctx.principal))) carryReads(ctx, input.given, run.id);
    return run.id;
  };
  return { runId: ctx.db.batch ? ctx.db.batch(save) : save() };
}

/** Record a wait on the Run and move it to waiting. Idempotent for the same reason. */
export async function markWaiting(
  ctx: RunsCtx,
  run: Run,
  w: { reason: WaitReason; taskId?: string | undefined; on?: string | undefined; wait?: Partial<WaitRow> },
): Promise<Run> {
  if (!isActive(run.status))
    raise(ctx, "validation.precondition_failed", "That run has finished.", {
      reason: "run_finished",
      status: run.status,
    });
  if (run.status === "waiting" && run.waitReason === w.reason) return run;
  let taskId = w.taskId;
  if (!taskId && w.reason === "key" && !isSandbox(run.kind)) taskId = await unblockStarter(ctx, run, w.reason);
  // A wait for something to happen reads the log from here on, so what happens before the next sweep is not missed.
  // Read first: "waiting" and what it waits for are written with nothing in between, or a child that ends then wakes nobody.
  const cursor = eventNames(w.wait?.on).length > 0 ? await ctx.runEvents?.head() : undefined;
  // read again: a stop that landed during the awaits above must not be written over
  run = findRun(ctx.db, run.id) ?? run;
  if (!isActive(run.status)) return run;
  run.status = "waiting";
  run.waitReason = w.reason;
  touch(ctx, run);
  saveWait(ctx.db, {
    runId: run.id,
    reason: w.reason,
    createdAt: ctx.now(),
    ...(cursor !== undefined ? { cursor } : {}),
    ...(taskId ? { taskId } : {}),
    ...(w.on ? { label: w.on } : {}),
    ...(w.wait ?? {}),
  });
  emitRun(ctx, "run.waiting", run.id, { reason: w.reason, taskId, on: readSomething(ctx, run.id) ? undefined : w.on });
  return run;
}

/** The person to ask: whoever started the Run, or its owner when a service or agent started it. */
const starterOf = (run: Run): string => (run.startedBy.startsWith("usr_") ? run.startedBy : run.owner);

/** A lost key (or an expired background token, when the caller passes the Unblock task itself) lands in the starter's Needs you as an Unblock (spec 2.13 Waiting). Best effort: the Run still waits if tasks is down. */
async function unblockStarter(ctx: RunsCtx, run: Run, reason: WaitReason): Promise<string | undefined> {
  if (!ctx.call) return undefined;
  try {
    const r = (await ctx.call(
      "tasks.create",
      clean({
        kind: "unblock",
        title:
          reason === "key"
            ? `A key is missing for ${run.name ?? "a run"}`
            : `${run.name ?? "A run"} needs you to sign in again`,
        summary:
          reason === "key"
            ? "The key was lost and no backup key is set. The run continues when you add one."
            : "The background sign-in expired. The run continues when you renew it.",
        assigned: { kind: "person", id: starterOf(run) },
        source: { kind: "run", id: run.id },
        idempotencyKey: `run-wait:${run.id}:${reason}`,
      }),
    )) as { task?: { id?: unknown } } | null;
    const id = r?.task?.id;
    return typeof id === "string" ? id : undefined;
  } catch {
    return undefined;
  }
}

export async function markWaitingCap(ctx: RunsCtx, input: In): Promise<unknown> {
  const run = seeRun(ctx, input.runId);
  const r = await markWaiting(ctx, run, { reason: input.reason, taskId: input.taskId, on: input.on });
  return { run: runOut(r, readTrigger(ctx.db, r.id)) };
}

export function resumeRun(ctx: RunsCtx, run: Run, reason?: WaitReason): Run {
  if (run.status !== "waiting")
    raise(ctx, "validation.precondition_failed", "That run is not waiting.", {
      reason: "not_waiting",
      status: run.status,
    });
  if (reason !== undefined && run.waitReason !== reason)
    raise(
      ctx,
      "validation.precondition_failed",
      `The run waits for ${run.waitReason ?? "something else"}, not ${reason}.`,
      { reason: "wrong_wait", waiting: run.waitReason },
    );
  const was = run.waitReason ?? reason ?? "background";
  run.status = "running";
  delete run.waitReason;
  touch(ctx, run);
  clearWait(ctx.db, run.id);
  emitRun(ctx, "run.resumed", run.id, { reason: was });
  return run;
}
export async function resume(ctx: RunsCtx, input: In): Promise<unknown> {
  const run = seeRun(ctx, input.runId);
  // An agent may continue a Run that waits for background work. A wait for a person's decision (approval of a held act, a key to paste) is answered by that decision, never by the agent that is waiting: no path
  // (a tool, an outside app, a Flow step) lets an agent satisfy the Gate this way (r-review, 19 Nov).
  if (ctx.principal.kind === "agent" && run.status === "waiting" && run.waitReason !== "background")
    raise(ctx, "permission.no_grant", "Only a person's decision continues a run that waits for one.", {
      reason: "wait_is_a_decision",
      waiting: run.waitReason,
    });
  return { run: ((x) => runOut(x, readTrigger(ctx.db, x.id)))(resumeRun(ctx, run, input.reason)) };
}

/** Move an active Run onto a definition version. Finished steps stay in the log. This does not resume, retry, or start the Run. */
export async function pinVersion(ctx: RunsCtx, input: In): Promise<unknown> {
  const run = seeRun(ctx, input.runId);
  if (!mayManage(ctx, run))
    raise(ctx, "permission.role_lacks_permission", "Only the owner or someone who manages runs can do that.", {
      reason: "manage_required",
    });
  const version = input.definitionVersion;
  if (typeof version !== "number" || !Number.isInteger(version) || version < 1)
    raise(ctx, "validation.bad_input", "A definition version is a whole number.");
  if (!isActive(run.status))
    raise(ctx, "validation.precondition_failed", "That run has already finished.", {
      reason: "run_finished",
      status: run.status,
    });
  if (run.definitionVersion === version) return { run: runOut(run, readTrigger(ctx.db, run.id)) };
  run.definitionVersion = version;
  touch(ctx, run);
  return { run: runOut(run, readTrigger(ctx.db, run.id)) };
}

/** How many of this owner's most recent finished Runs of the same kind and name failed in a row, this one included. */
function consecutiveFailures(db: Db, run: Run): number {
  const rows = db.all(
    "SELECT status FROM runs_items WHERE kind = ? AND owner = ? AND COALESCE(name, '') = ? AND status IN ('succeeded', 'failed') AND deleted_at IS NULL ORDER BY ended_at DESC, id DESC LIMIT 50",
    run.kind,
    run.owner,
    run.name ?? "",
  ) as { status: string }[];
  let n = 0; // the Run itself is the newest row, already written as failed
  for (const r of rows) {
    if (r.status !== "failed") break;
    n += 1;
  }
  return Math.max(1, n);
}

/** The run of the same automation that ended just before this one, when it failed. Branches are not runs of their own here: they are left out before counting to 200, or one long list would be all there is to see. */
function lastFailed(db: Db, run: Run): string | undefined {
  const rows = db.all(
    "SELECT id, status FROM runs_items AS r WHERE kind = ? AND subject LIKE ? AND id != ? AND status IN ('succeeded', 'failed') AND deleted_at IS NULL AND NOT EXISTS (SELECT 1 FROM runs_items AS p WHERE p.id = r.parent_run AND p.subject LIKE ? AND (p.ended_at IS NULL OR p.ended_at > r.started_at)) ORDER BY ended_at DESC, started_at DESC, id DESC LIMIT 200",
    run.kind,
    `%"${run.subject!.id}"%`,
    run.id,
    `%"${run.subject!.id}"%`,
  ) as { id: string; status: string }[];
  const before = rows.find((r) => {
    const found = findRun(db, r.id);
    return found !== undefined && !isBranch(db, found);
  });
  return before?.status === "failed" ? before.id : undefined;
}

export interface FinishOpts {
  summary?: string | undefined;
  costMicros?: number | undefined;
  error?: { code: string; message: string; step?: string | undefined } | undefined;
  by?: string | undefined;
  reason?: string | undefined;
  /** what ended a wait */
  came?: { type: string; payload?: unknown } | undefined;
}

type Wake = { threadId: string; agentId: string; personId: string; messageId?: string };
/** The agent whose wait this is, the chat it was in and the person it works for: the engine starts it again there (engine.wait_ended). */
function wakeOf(ctx: RunsCtx, run: Run, came: FinishOpts["came"]): { wake?: Wake } {
  const threadId = run.kind === "wait" ? readWait(ctx.db, run.id)?.wakeThread : undefined;
  if (threadId === undefined || !run.startedBy.startsWith("agt_") || !run.owner.startsWith("usr_")) return {};
  // only a message of the chat the agent waits in: it may have started the agent already. One from elsewhere is not named
  const p = (came?.type === "message.received" ? came.payload : undefined) as
    | { threadId?: unknown; messageId?: unknown }
    | undefined;
  const own = p?.threadId === threadId && typeof p.messageId === "string" ? { messageId: p.messageId } : {};
  return { wake: { threadId, agentId: run.startedBy, personId: run.owner, ...own } };
}

/** Close a Run. Idempotent for the same status; a different status on a finished Run is refused. */
export async function finishRun(
  ctx: RunsCtx,
  run: Run,
  status: "succeeded" | "failed" | "stopped",
  o: FinishOpts = {},
): Promise<Run> {
  if (!isActive(run.status)) {
    if (run.status === status) return run;
    raise(
      ctx,
      "validation.precondition_failed",
      `That run already ${run.status === "succeeded" ? "succeeded" : run.status}.`,
      { reason: "run_finished", status: run.status },
    );
  }
  run.status = status;
  delete run.waitReason;
  run.endedAt = ctx.now();
  if (o.summary !== undefined) run.summary = unquoted(ctx, run.id, o.summary);
  if (o.costMicros !== undefined) run.costMicros = o.costMicros;
  touch(ctx, run);
  const wake = wakeOf(ctx, run, o.came);
  clearWait(ctx.db, run.id);
  if (status === "stopped") {
    // the steps that never finished stop with the Run
    for (const s of latestSteps(ctx.db, run.id))
      if (!isTerminalStep(s.state)) saveStep(ctx.db, { ...s, state: "stopped", endedAt: ctx.now() });
    patchExtra(ctx.db, run.id, clean({ stopReason: o.reason, stoppedBy: o.by ?? ctx.principal.id }));
    const by = o.by ?? ctx.principal.id;
    // a person who stops a wait, or the agent that stops its own, does not want it to start; stopped by anything else, the agent must not stay asleep
    const wanted = !by.startsWith("usr_") && by !== run.startedBy;
    emitRun(ctx, "run.stopped", run.id, { by, reason: o.reason, ...(wanted ? wake : {}) });
  } else if (status === "succeeded") {
    emitRun(ctx, "run.succeeded", run.id, {
      kind: run.kind,
      summary: run.summary,
      costMicros: run.costMicros,
      ...wake,
    });
    await fineAgain(ctx, run);
  } else {
    const raw = o.error ?? { code: "run.failed", message: o.summary ?? "The run failed." };
    const err = { ...raw, message: unquoted(ctx, run.id, raw.message) };
    const consecutive = consecutiveFailures(ctx.db, run);
    patchExtra(
      ctx.db,
      run.id,
      clean({ errorCode: err.code, errorMessage: err.message, errorStep: err.step, consecutive }),
    );
    emitRun(ctx, "run.failed", run.id, {
      kind: run.kind,
      step: readSomething(ctx, run.id) ? undefined : err.step,
      code: err.code,
      message: err.message,
      owner: run.owner,
      consecutive,
      ...wake,
    });
    await needsYou(ctx, run, err.message);
  }
  noteParent(ctx, run);
  return run;
}

// A child can finish while its parent is still inside the coordinator step, before that step has parked. Remember the parent until the wait is recorded.
const childSettled = new Set<string>();

function noteParent(ctx: RunsCtx, run: Run): void {
  const parentId = run.parentRun;
  if (!parentId) return;
  const parent = findRun(ctx.db, parentId);
  if (!parent || !isActive(parent.status)) return;
  if (parent.status === "waiting") {
    const on = readWait(ctx.db, parent.id)?.on as { event?: string } | undefined;
    if (on?.event === "run.child_terminal") {
      try {
        resumeRun(ctx, parent, parent.waitReason);
      } catch {
        /* already resumed */
      }
    }
    return;
  }
  childSettled.add(parentId);
}

/** A failed Run lands in the owner's Needs you as an Unblock task (spec 2.13). Sandbox Runs (test mode, replay) stay quiet. Best effort. */
async function needsYou(ctx: RunsCtx, run: Run, message: string): Promise<void> {
  if (!ctx.call || isSandbox(run.kind) || isBranch(ctx.db, run)) return;
  // a branch that broke knows why; the run around it only knows which branch it was
  const broke = childIds(ctx.db, run.id)
    .map((id) => findRun(ctx.db, id))
    .find((c) => c?.status === "failed" && isBranch(ctx.db, c));
  const reason = broke ? readExtra(ctx.db, broke.id).errorMessage : undefined;
  try {
    await ctx.call(
      "tasks.create",
      clean({
        kind: "unblock",
        title: `${run.name ?? "A run"} failed`,
        summary: reason ? `${message} ${reason}` : message,
        why: "A run you own stopped with an error. Retry it or undo what it changed.",
        assigned: { kind: "person", id: run.owner },
        source: { kind: "run", id: run.id },
        recordId: run.subject?.type === "record" ? run.subject.id : undefined,
        idempotencyKey: `run-failed:${run.id}`,
        // one open task per automation, which outlives the failed run (modules/tasks/handlers/failures.ts)
        notes: { "run.failed": run.subject?.type === "automation" ? run.subject.id : run.id },
      }),
    );
  } catch {
    /* the failure is already on the Run and in run.failed; Needs you catches up through the notification */
  }
}

/** An automation that ran through again closes the task that said it failed. A run inside another says nothing about the whole, and a test run proves nothing. Best effort. */
async function fineAgain(ctx: RunsCtx, run: Run): Promise<void> {
  if (!ctx.call || isSandbox(run.kind) || run.subject?.type !== "automation" || isBranch(ctx.db, run)) return;
  const failed = lastFailed(ctx.db, run);
  if (!failed) return;
  try {
    await ctx.call("tasks.withdraw", { sourceKind: "run", sourceId: failed, note: "The automation ran through again. Nothing to do." });
  } catch {
    // the run itself succeeded: the task stays for its owner to close
    ctx.log?.warn("runs: the task about an earlier failure could not be closed", { runId: failed });
  }
}

export async function finish(ctx: RunsCtx, input: In): Promise<unknown> {
  const run = seeRun(ctx, input.runId);
  onlyVyreWrites(ctx, ofAutomation(run));
  const r = await finishRun(ctx, run, input.status, {
    summary: input.summary,
    costMicros: input.costMicros,
    error: input.error,
  });
  return { run: runOut(r, readTrigger(ctx.db, r.id)) };
}

// ---- stop, retry, replay ----

function childIds(db: Db, parentId: string): string[] {
  return (
    db.all(
      "SELECT id FROM runs_items WHERE parent_run = ? AND deleted_at IS NULL ORDER BY started_at ASC, id ASC",
      parentId,
    ) as { id: string }[]
  ).map((r) => r.id);
}

/** Stop this run, then every unfinished descendant. A run that already finished stays as it is. The parent is stopped first so a child cannot wake it. */
async function halt(ctx: RunsCtx, run: Run, reason: string | undefined, seen: Set<string>): Promise<void> {
  if (seen.has(run.id)) return;
  seen.add(run.id);
  const fresh = findRun(ctx.db, run.id);
  if (!fresh) return;
  if (isActive(fresh.status)) await finishRun(ctx, fresh, "stopped", { by: ctx.principal.id, reason });
  for (const id of childIds(ctx.db, fresh.id)) {
    const child = findRun(ctx.db, id);
    if (child) await halt(ctx, child, reason, seen);
  }
}

export async function stop(ctx: RunsCtx, input: In): Promise<unknown> {
  const run = manageRun(ctx, input.runId);
  await stopRun(ctx, run, input.reason);
  const done = findRun(ctx.db, run.id) ?? run;
  return { run: runOut(done, readTrigger(ctx.db, done.id)) };
}
/** Stop a Run and what it started. Who may is decided before. */
export async function stopRun(ctx: RunsCtx, run: Run, reason: string | undefined): Promise<void> {
  if (run.status !== "stopped" && !isActive(run.status))
    raise(ctx, "validation.precondition_failed", "That run has already finished.", {
      reason: "run_finished",
      status: run.status,
    });
  await halt(ctx, run, reason, new Set());
}

export async function retry(ctx: RunsCtx, input: In): Promise<unknown> {
  const old = manageRun(ctx, input.runId);
  await mustSeeWhatItRead(ctx, old.id);
  if (old.status !== "failed" && old.status !== "stopped")
    raise(ctx, "validation.precondition_failed", "Only a failed or stopped run can be retried.", {
      reason: "not_retryable",
      status: old.status,
    });
  const steps = latestSteps(ctx.db, old.id);
  // A retry goes on from the step that did not finish: what already ran has already happened, and running a send again is a separate, confirmed act (automations.replay).
  const from =
    (input.fromStep as string | undefined) ?? steps.find((s) => s.state !== "succeeded" && s.state !== "skipped")?.step;
  const at = from === undefined ? undefined : steps.find((s) => s.step === from);
  if (from !== undefined && !at)
    raise(ctx, "validation.precondition_failed", "That run has no such step.", { reason: "unknown_step", step: from });
  const run = newRun(ctx, {
    kind: old.kind,
    name: old.name,
    owner: old.owner,
    subject: old.subject,
    definitionVersion: old.definitionVersion,
    parentRun: old.id,
  });
  patchExtra(ctx.db, run.id, clean({ retryOf: old.id, fromStep: from }));
  carryReads(ctx, old.id, run.id);
  // the steps before it keep their results, so the engine resumes at that step
  if (at)
    for (const s of steps)
      if (s.ord < at.ord && (s.state === "succeeded" || s.state === "skipped"))
        saveStep(ctx.db, { ...s, runId: run.id, attempt: 1, idemKey: idemKeyFor(run.id, s.step, 1) });
  // the new run's start event came first; the retry link follows it, and whoever owns the plan picks it up from there (automations.run_retried)
  emitRun(ctx, "run.retried", old.id, { newRunId: run.id, fromStep: from });
  return { runId: run.id };
}

export async function replay(ctx: RunsCtx, input: In): Promise<unknown> {
  const src = seeRun(ctx, input.runId);
  const version = (input.version as "same" | "current" | undefined) ?? "same";
  const run = newRun(ctx, {
    kind: "replay",
    name: src.name ? `Replay of ${src.name}` : undefined,
    owner: ctx.actingFor ?? ctx.principal.id,
    subject: src.subject,
    definitionVersion: version === "same" ? src.definitionVersion : undefined,
    parentRun: src.id,
  });
  patchExtra(ctx.db, run.id, clean({ replayOf: src.id, replayVersion: version }));
  carryReads(ctx, src.id, run.id);
  return { runId: run.id };
}

// ---- reads ----

export async function get(ctx: RunsCtx, input: In): Promise<unknown> {
  const x = seeRun(ctx, input.runId);
  const code = readExtra(ctx.db, x.id).errorCode;
  const errorCode = code === undefined || (await hiddenFromAgent(ctx, x.id)) ? undefined : code;
  return { run: clean({ ...runOut(x, readTrigger(ctx.db, x.id)), errorCode }) };
}
/** The status of up to 200 Runs in one call, for the host's sweeps. EVERY id asked gets an answer: its status, or "gone" for a Run that is not there (the host sees every Run, so nothing is hidden by who asks). */
export async function states(ctx: RunsCtx, input: In): Promise<unknown> {
  if (!isTrustedService(ctx.principal)) raise(ctx, "permission.no_grant", "Only the server reads many Runs at once.");
  const ids = input.runIds as string[];
  if (ids.length > 200)
    raise(ctx, "validation.bad_input", "Ask for at most 200 Runs at a time.", { reason: "too_many" });
  const out: { runId: string; status: string }[] = [];
  for (const id of ids) {
    const r = findRun(ctx.db, id);
    out.push({ runId: id, status: r ? r.status : "gone" });
  }
  return { states: out };
}
export async function list(ctx: RunsCtx, input: In): Promise<unknown> {
  const rows = await listRuns(ctx, {
    scope: input.scope,
    ownerId: input.ownerId,
    subject: input.subject,
    kinds: input.kinds,
    statuses: input.statuses,
    since: input.since,
  });
  const p = page(rows, input.cursor, input.limit);
  return clean({ runs: p.rows.map((x) => runOut(x, readTrigger(ctx.db, x.id))), next: p.next, total: p.total });
}
export async function steps(ctx: RunsCtx, input: In): Promise<unknown> {
  seeRun(ctx, input.runId);
  if (await hiddenFromAgent(ctx, input.runId)) return { steps: [], closed: true };
  const closed = !isTrustedService(ctx.principal) && !(await mayReadWhatItRead(ctx, input.runId));
  const p = page(allSteps(ctx.db, input.runId), input.cursor, input.limit);
  const notes = ctx.db.all("SELECT step, attempt, note FROM runs_step_notes WHERE run_id = ?", input.runId) as {
    step: string;
    attempt: number;
    note: string;
  }[];
  const shownSteps = p.rows.map((s) => {
    const mine = notes.filter((n) => n.step === s.step && n.attempt === s.attempt).map((n) => n.note);
    return mine.length > 0 ? { ...stepOut(s), notes: mine } : stepOut(s);
  });
  return clean({
    steps: closed ? hideQuotes(shownSteps) : shownSteps,
    ...(closed ? { closed } : {}),
    next: p.next,
    total: p.total,
  });
}
export async function peopleCounts(ctx: RunsCtx, input: In): Promise<unknown> {
  return { people: await foldedCounts(ctx, input.statuses) };
}
export async function count(ctx: RunsCtx, input: In): Promise<unknown> {
  return { count: await countRuns(ctx, input.scope, input.statuses) };
}
export async function status(ctx: RunsCtx): Promise<unknown> {
  const t0 = performance.now();
  const h = engineHealth(ctx.db, ctx.now());
  return clean({
    state: h.state,
    detail: h.detail,
    latencyMs: Math.max(0, Math.round(performance.now() - t0)),
    queued: h.queued,
    stuck: h.stuck,
  });
}

// ---- keys and the step log ----

export async function recordKey(ctx: RunsCtx, input: In): Promise<unknown> {
  const run = seeRun(ctx, input.runId);
  return { run: ((x) => runOut(x, readTrigger(ctx.db, x.id)))(applyKey(ctx, run, input)) };
}
function applyKey(
  ctx: RunsCtx,
  run: Run,
  k: { step?: string; keyUsed: string; modelUsed?: string; fellBackFrom?: string; reason?: string },
): Run {
  run.keyUsed = k.keyUsed;
  if (k.modelUsed !== undefined) run.modelUsed = k.modelUsed;
  touch(ctx, run);
  if (k.fellBackFrom !== undefined)
    emitRun(
      ctx,
      "run.key_fallback",
      run.id,
      clean({
        step: k.step,
        fromKey: k.fellBackFrom,
        toKey: k.keyUsed,
        reason: k.reason ?? "The key was lost; the backup key took over.",
      }),
    );
  return run;
}

const sameRow = (a: StepRow, b: Omit<StepRow, "ord">): boolean =>
  a.state === b.state &&
  a.branch === b.branch &&
  a.inputRef === b.inputRef &&
  a.outputRef === b.outputRef &&
  a.error?.code === b.error?.code &&
  a.error?.message === b.error?.message;

/** One row of the durable step log. Idempotent by (run, step, attempt): the same row twice is a no-op, a terminal row never goes back. */
export async function recordStep(ctx: RunsCtx, input: In): Promise<unknown> {
  const run = seeRun(ctx, input.runId);
  onlyVyreWrites(ctx, ofAutomation(run));
  const next: Omit<StepRow, "ord"> = clean({
    runId: run.id,
    step: input.step,
    attempt: input.attempt,
    state: input.state as StepState,
    branch: input.branch,
    inputRef: input.inputRef,
    outputRef: input.outputRef,
    error: input.error,
    traceSpan: input.traceSpan,
    idemKey: idemKeyFor(run.id, input.step, input.attempt),
  });
  const have = findStep(ctx.db, run.id, input.step, input.attempt);
  if (have) {
    if (sameRow(have, next)) return { ok: true };
    // a step the Run's stop marked stopped may still report how it ended; every other finished step is final
    if (isTerminalStep(have.state) && have.state !== "stopped")
      raise(ctx, "validation.precondition_failed", "That step already finished; a retry is a new attempt.", {
        reason: "step_terminal",
        step: input.step,
        attempt: input.attempt,
        state: have.state,
      });
  }
  if (!isActive(run.status) && !(run.status === "stopped" && isTerminalStep(next.state))) {
    raise(ctx, "validation.precondition_failed", "That run has finished.", {
      reason: "run_finished",
      status: run.status,
    });
  }
  if (!have && countStepRows(ctx.db, run.id) >= HARD_STEP_ROWS)
    raise(ctx, "validation.too_large", "This run has more steps than a run may log.", {
      reason: "step_log_full",
      limit: HARD_STEP_ROWS,
    });
  const now = ctx.now();
  saveStep(ctx.db, {
    ...next,
    ...(have ? { ord: have.ord } : {}),
    ...(have?.startedAt !== undefined
      ? { startedAt: have.startedAt }
      : next.state === "pending"
        ? {}
        : { startedAt: now }),
    ...(isTerminalStep(next.state) ? { endedAt: now } : {}),
    ...(have?.inputJson ? { inputJson: have.inputJson } : {}),
    ...(have?.outputJson ? { outputJson: have.outputJson } : {}),
  });
  if (run.status === "queued" && next.state === "running") {
    run.status = "running";
    touch(ctx, run);
  } else if (isActive(run.status)) touch(ctx, run);
  return { ok: true };
}

// ---- waits: wait_for, wake, timeouts ----

export async function waitFor(ctx: RunsCtx, input: In): Promise<unknown> {
  const on = input.on as { event?: string; filter?: unknown; run?: string; at?: number };
  const timeout = parseDuration(ctx, input.timeout);
  if (on.run && (!findRun(ctx.db, on.run) || (await shutToMe(ctx, on.run))))
    raise(ctx, "validation.not_found", "The run to wait for does not exist.", { reason: "no_such_run" });
  await needChats(ctx, [input.threadId]);
  // where the agent is, by the server's own word for the turn, never by a chat it names
  const wakeThread = ctx.principal.kind === "agent" ? ctx.thread : undefined;
  // A wait of an agent in a chat is that chat's: its label, its note and where it wakes are for who may read it, not for everybody who sees the work it waits for. Any other wait is filed with that work, whatever the caller names.
  const home = wakeThread ? { threadId: wakeThread } : on.run ? homeOf(ctx, on.run) : undefined;
  const now = ctx.now();
  const run = newRun(ctx, {
    kind: "wait",
    name: input.label ?? describeOn(on),
    owner: ctx.actingFor ?? ctx.principal.id,
    subject: home?.subject ?? input.subject,
    threadId: home?.threadId ?? input.threadId ?? ctx.thread,
  });
  run.status = "waiting";
  run.waitReason = "background";
  touch(ctx, run);
  const cursor = eventNames(on).length > 0 ? await ctx.runEvents?.head() : undefined;
  saveWait(ctx.db, {
    runId: run.id,
    reason: "background",
    on,
    untilAt: now + timeout,
    createdAt: now,
    ...(cursor !== undefined ? { cursor } : {}),
    ...(wakeThread ? { wakeThread } : {}),
    ...(input.label ? { label: input.label } : {}),
    ...(typeof input.note === "string" && input.note.trim() !== "" ? { note: input.note.trim().slice(0, 600) } : {}),
  });
  // it goes on later with what this turn was asked to do, so whose word that is goes along. Without it the agent still wakes, for nobody's
  if (wakeThread) {
    try {
      await ctx.call?.("host.hook.call.engine.keep_word", { input: { id: run.id } });
    } catch (e) {
      ctx.log?.warn("runs: whose word a wait goes on with could not be kept, so it wakes for nobody's", { runId: run.id, error: e instanceof Error ? e.message : String(e) });
    }
  }
  emitRun(ctx, "run.waiting", run.id, { reason: "background", on: describeOn(on) });
  // waiting for a Run that already ended is a match: the next sweep ends the wait (a capability may only emit the events it declares)
  return { runId: run.id };
}

/** The Run is parked by a step of its plan (drive wrote that step as waiting), not by runs.mark_waiting. */
function inStepWait(ctx: RunsCtx, run: Run): boolean {
  const rows = allSteps(ctx.db, run.id);
  return rows.length > 0 && rows[rows.length - 1]!.state === "waiting";
}

async function endWait(
  ctx: RunsCtx,
  run: Run,
  summary: string,
  timedOut: boolean,
  came?: FinishOpts["came"],
): Promise<void> {
  if (run.kind === "wait") {
    await finishRun(ctx, run, "succeeded", { summary, came });
    return;
  }
  // a Wait step that times out is resumed; the step reads the clock and ends with resumedBy timeout, so the Run goes on
  if (timedOut && !inStepWait(ctx, run)) {
    await finishRun(ctx, run, "failed", { summary, error: { code: "run.wait_timeout", message: summary } });
    return;
  }
  resumeRun(ctx, run);
}

/** A calendar delete ends only the wait that is bound to that event. cancelOn has no filter, so this is separate from it. */
function anchorDeleted(w: WaitRow, ev: { type: string; payload?: unknown }): boolean {
  if (ev.type !== "calendar_event.deleted") return false;
  const on = w.on as { anchorId?: string; filter?: { eventId?: string } } | undefined;
  const anchor = on?.anchorId ?? on?.filter?.eventId;
  if (!anchor) return false;
  return (ev.payload as { eventId?: unknown } | null)?.eventId === anchor;
}

/** Events whose `summary` is words Vyre wrote for the one who waits: how a terminal command ended, and that a line appeared. */
const TELLS_WAITER: ReadonlySet<string> = new Set(["run.node_ended", "terminal.line_matched"]);
const ENDED: ReadonlySet<string> = new Set(["run.succeeded", "run.failed", "run.stopped"]);

/** What ended a wait. Whoever reads the wait may not be allowed to read what happened, so it never says what came of it: for work, which one and how it ended. */
function whatCame(ev: { type: string; payload?: unknown }): string {
  const p = (ev.payload ?? {}) as { summary?: unknown; runId?: unknown };
  if (ENDED.has(ev.type) && typeof p.runId === "string") return `Run ${p.runId} ${ev.type.slice("run.".length)}.`;
  const words = TELLS_WAITER.has(ev.type) && typeof p.summary === "string" ? p.summary.trim().slice(0, 300) : "";
  return `Matched ${ev.type}.${words === "" ? "" : ` ${words}`}`;
}

/** What a wait ends with: the result, then the note the agent left, so it picks up where it was. */
function withNote(w: WaitRow, summary: string): string {
  return w.note ? `${summary} Your note: ${w.note}` : summary;
}

/** Whoever was taken out of the chat of that work since they began to wait is not told how it ended: their wait times out. A plan that waits for work of its own goes on. */
const keptFrom = async (ctx: RunsCtx, wait: Run, target: string): Promise<boolean> =>
  wait.kind === "wait" &&
  (await shutTo(ctx, wait.owner, target).catch((e: unknown) => {
    ctx.log?.warn("runs: a wait is left open, its person can not be checked", { runId: wait.id, error: e instanceof Error ? e.message : String(e) });
    return true; // a suspended person, for one: their wait stays open alone, and the others go on
  }));

/** The event consumer for waiting Runs: a matching event wakes the Run; a cancel-on event stops it. Call once per event from the trigger consumer. */
export async function wake(ctx: RunsCtx, ev: { type: string; payload?: unknown }): Promise<string[]> {
  const woken: string[] = [];
  for (const w of allWaits(ctx.db)) {
    const run = findRun(ctx.db, w.runId);
    if (!run || run.status !== "waiting") continue;
    const cancel = w.cancelOn as { events?: string[] } | string[] | undefined;
    const cancelEvents = Array.isArray(cancel) ? cancel : cancel?.events;
    if (cancelEvents?.includes(ev.type) || anchorDeleted(w, ev)) {
      await finishRun(ctx, run, "stopped", { by: "system", reason: withNote(w, `Canceled by ${ev.type}.`) });
      continue;
    }
    if (matches(w.on, { type: ev.type, payload: ev.payload })) {
      const on = w.on as { run?: string } | undefined;
      if (on?.run !== undefined && (await keptFrom(ctx, run, on.run))) continue;
      await endWait(
        ctx,
        run,
        withNote(w, on?.run ? `Run ${on.run} ${ev.type.slice("run.".length)}.` : whatCame(ev)),
        false,
        ev,
      );
      woken.push(run.id);
    }
  }
  return woken;
}
/** The clock consumer: ends waits whose time came, waits on a Run that has ended, and waits past their timeout. Returns the Runs it ended. */
export async function sweepWaits(ctx: RunsCtx): Promise<string[]> {
  const now = ctx.now();
  const done: string[] = [];
  const head = await ctx.runEvents?.head();
  for (const w of allWaits(ctx.db)) {
    const run = findRun(ctx.db, w.runId);
    if (!run || run.status !== "waiting") continue;
    const on = w.on as { at?: number; run?: string } | undefined;
    const target = on?.run ? findRun(ctx.db, on.run) : undefined;
    if (target && !isActive(target.status) && !(await keptFrom(ctx, run, target.id))) {
      await endWait(ctx, run, withNote(w, `Run ${target.id} ${target.status}.`), false);
      done.push(run.id);
      continue;
    }
    const came = head !== undefined ? await eventFor(ctx, run, w, head) : null;
    if (came) {
      await endWait(ctx, run, withNote(w, whatCame(came)), false, came);
      done.push(run.id);
      continue;
    }
    if (on?.at !== undefined && on.at <= now) {
      await endWait(ctx, run, withNote(w, "The time came."), false);
      done.push(run.id);
      continue;
    }
    if (w.untilAt !== undefined && w.untilAt <= now) {
      await endWait(ctx, run, withNote(w, `Timed out waiting${w.label ? ` for ${w.label}` : ""}.`), true);
      done.push(run.id);
    }
  }
  return done;
}

// ---- the engine ----

/** An outward step the server stopped under. The Run fails into Needs you, and retrying it is the person's call. */
export const LOST_STEP = "run.lost_step";
export const LOST_STEP_WORDS =
  "The server stopped while this step was running, so it may or may not have gone out. Check, then retry the run from this step.";

/** An outward step asked to try again by itself, when its first try may have gone out: the answer was lost on the way back. */
export const MAYBE_GONE_WORDS =
  "It may or may not have gone out, so it was not tried again. Check, then retry the run from this step.";

export interface RetryPolicy {
  max: number;
  backoff: "none" | "linear" | "exp";
  baseMs: number;
}
export const NO_RETRY: RetryPolicy = { max: 0, backoff: "none", baseMs: 0 };
const BACKOFF_CAP_MS = 3_600_000;
/** Delay before attempt+1 after attempt failed: none 0, linear base*attempt, exp base*2^(attempt-1), capped at an hour. */
export function backoffMs(p: RetryPolicy, attempt: number): number {
  if (p.backoff === "none") return 0;
  const raw = p.backoff === "linear" ? p.baseMs * attempt : p.baseMs * 2 ** (attempt - 1);
  return Math.min(BACKOFF_CAP_MS, Math.max(0, Math.round(raw)));
}

export interface PlanStep {
  id: string;
  /** Catalogue step key when the host built the plan. An AI step waits on a lost key. A connection step does not. */
  key?: string;
  branch?: string;
  input?: unknown;
  retry?: RetryPolicy;
  effects?: "read" | "write" | "outward";
  /** output a sandbox records instead of running a write or outward step (StepDef.sample) */
  sample?: unknown;
  /** next step when this one is skipped and does not run; null ends the run */
  next?: string | null;
}
/** A step someone outside can tell was run twice: an outward act, and two the catalogue calls less (an event with guests invites them, code with a host may post to it). For the repeat rule only. */
function reachesOthers(step: PlanStep): boolean {
  if (step.effects === "outward") return true;
  const field = step.key === "calendar.create_event" ? "attendees" : step.key === "code" ? "hosts" : null;
  const v = field ? (step.input as Record<string, unknown> | undefined)?.[field] : undefined;
  return Array.isArray(v) ? v.length > 0 : Boolean(v);
}
export interface StepResult {
  output?: unknown;
  /** the step to run next; null ends the Run; absent means the next step of the plan */
  next?: string | null;
  /** park the Run: the step continues when the Run is resumed */
  wait?: StepWait;
  /** plain lines for the Run log, kept with the step */
  notes?: string[];
  /** the step's input with its blanks filled in: the Run's history shows this, not the blanks. A step that throws puts it on the error. */
  given?: unknown;
}
/** What a step asks the engine to park the Run on. `on` is the label; the rest is registered on the wait row so the event and clock consumers can end it. */
export interface StepWait {
  reason: WaitReason;
  taskId?: string;
  on?: string;
  /** wake at this time */
  at?: number;
  /** wake on this event */
  event?: { event: string; filter?: unknown };
  /** give up at this time: the step is called again and ends with resumedBy timeout (the Run does not fail) */
  timeoutAt?: number;
  /** events that cancel the wait and stop the Run */
  cancelOn?: string[];
  /** calendar event a milestone wait follows */
  anchorId?: string;
  /** another Run this wait follows; a matching run.succeeded, run.failed, or run.stopped wakes it */
  runId?: string;
}
export interface StepCall {
  attempt: number;
  /** run:step:attempt, the idempotency key to hand to the capability */
  key: string;
  /** the same for every try of this step, a person's Retry included; a step repeated after it went through gets a new one (onceOf) */
  once?: string;
  /** the step went through before and somebody chose to do it again */
  redone?: boolean;
  input: unknown;
  /** results of the steps that already succeeded, by step id */
  outputs: Readonly<Record<string, unknown>>;
  sandbox: boolean;
  /** the step is continuing after a wait or a crash */
  resumed: boolean;
  /** when this step first started; kept across waits and crashes so a Wait can tell a time that came from a timeout */
  startedAt: number;
  /** wake time stored on the waiting step row, so a milestone can keep it when the anchor cannot be re-read */
  priorAt?: number;
}
export type Executor = (step: PlanStep, call: StepCall) => Promise<StepResult>;

/** Where a Run goes after a step: what the step answered, else what the plan says of it, else the one after it on the plan. null ends the Run. */
function following(said: string | null | undefined, step: PlanStep, plan: readonly PlanStep[], idx: number): string | undefined {
  const to = said !== undefined ? said : step.next;
  return to === undefined ? plan[idx + 1]?.id : (to ?? undefined);
}
export interface DriveOptions {
  /** a ceiling on step rows in one drive of one Run (loops); default 500 */
  maxSteps?: number;
  /** wait in-process for a retry delay; without it drive returns {retryAt} and the scheduler calls it again */
  sleep?: (ms: number) => Promise<void>;
  /** the key to fall to when the first one is lost (provider.auth_failed) */
  backupKey?: string;
  summary?: (steps: number) => string;
  /** The server is stopping: no further step begins, and one that is cut off is not a failure. The Run stays open and the next start drives it on. */
  stopping?: () => boolean;
}
export interface DriveResult {
  status: RunStatus;
  retryAt?: number;
  failedStep?: string;
}

/** An AI model key can fall over to a backup key. A revoked Google or Microsoft connection is a failed step, so the same connection can be reconnected and retried. */
function waitsForWorkingKey(step: PlanStep, code: string): boolean {
  if (code === "key.lost") return true;
  if (code !== "provider.auth_failed") return false;
  return isAi(step);
}
const isAi = (step: PlanStep): boolean => step.key === "ai" || (step.key === undefined && step.id === "ai");
/** How long a step that met "not the scheduling computer" waits before the lease holder tries it. */
export const SCHEDULER_WAIT_MS = 10_000;
/** How often a Run that waits for paused AI, or for a license, looks again by itself. */
export const PAUSE_LOOK_MS = 60 * 60_000;
interface Caught {
  code: string;
  message: string;
  retryable: boolean;
  /** the step is certain that nothing went out */
  nothingLeft?: true;
  reason?: string;
  /** The input the engine refused, when the refusal names one ("/assigned: ..."): a failure sentence says it in words. */
  field?: string;
}
const stepWords = (key: string): string =>
  (registry.steps.find((x) => x.key === key)?.title ?? key).replace(/^[^:·]{1,40}\s*[:·]\s+/, "");
function caught(e: unknown): Caught {
  const he = (
    e as {
      error?: {
        code?: unknown;
        message?: unknown;
        retryable?: unknown;
        details?: { reason?: unknown; errors?: unknown };
      };
    } | null
  )?.error;
  if (he && typeof he.code === "string") {
    const first = Array.isArray(he.details?.errors) ? he.details.errors[0] : undefined;
    const field = typeof first === "string" ? /^\/([A-Za-z0-9_]+)/.exec(first)?.[1] : undefined;
    return {
      code: he.code,
      message: typeof he.message === "string" ? he.message : he.code,
      retryable: he.retryable !== false,
      ...(nothingLeft(e) ? { nothingLeft: true as const } : {}),
      ...(typeof he.details?.reason === "string" ? { reason: he.details.reason } : {}),
      ...(field ? { field } : {}),
    };
  }
  const m = (e as { message?: unknown } | null)?.message;
  return { code: "step.failed", message: typeof m === "string" && m ? m : "The step failed.", retryable: true };
}
const parseJson = (s: string | undefined): unknown => {
  if (s === undefined) return undefined;
  try {
    return JSON.parse(s);
  } catch {
    return undefined;
  }
};

// Same shapes containsSecret flags. A page token is a cursor, not a secret, even though the name contains "token".
const SECRET_KEY = /(secret|password|authorization|cookie|token|api[-_]?key|credential)/i;
const SECRET_VALUE = /^(?:bearer\s+|sk-|key_)/i;

function pageTokenField(key: string): boolean {
  if (!/page[-_]?tokens?/i.test(key)) return false;
  const rest = key.replace(/page[-_]?tokens?/gi, "");
  return !SECRET_KEY.test(rest);
}

function redactString(value: string): string {
  if (SECRET_VALUE.test(value.trim())) return "[redacted]";
  return value.replace(/bearer\s+\S+/gi, "Bearer [redacted]").replace(/\bsk-\S+/g, "[redacted]");
}

/** Field names stay. Secret values do not. A page token value stays unless that value is itself a secret. */
function redactForLog(value: unknown): unknown {
  if (typeof value === "string") return redactString(value);
  if (Array.isArray(value)) return value.map((item) => redactForLog(item));
  if (!value || typeof value !== "object") return value;
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    out[key] = !pageTokenField(key) && SECRET_KEY.test(key) ? "[redacted]" : redactForLog(item);
  }
  return out;
}

function logJson(value: unknown): string {
  return JSON.stringify(redactForLog(value ?? null));
}

/**
 * What marks this step as one act, however often it is tried. The mark names the first Run that tried it: a Retry is the same act again. When the step had gone through in the Run that was retried, somebody chose
 * to do it once more, and that is a new act. A replay is not followed: it is a new act from the start.
 */
function onceOf(db: Db, runId: string, step: string): { once: string; redone?: true } {
  let root = runId;
  for (const seen = new Set([runId]); ; ) {
    const old = readExtra(db, root).retryOf;
    if (!old || seen.has(old)) return { once: `${root}:${step}` };
    if (latestSteps(db, old).find((s) => s.step === step)?.state === "succeeded") return { once: `${root}:${step}`, redone: true };
    seen.add(old);
    root = old;
  }
}

/** Recorded outputs of the Run a replay copies, by step. */
function recordedOutputs(db: Db, runId: string): Record<string, unknown> {
  const src = readExtra(db, runId).replayOf;
  const out: Record<string, unknown> = {};
  if (!src) return out;
  for (const s of latestSteps(db, src)) if (s.state === "succeeded") out[s.step] = parseJson(s.outputJson);
  return out;
}

/**
 * Run a plan of steps to its end, a wait, a pending retry or a failure.
 * - Every attempt is a row in the step log, written running before the executor is called and succeeded or failed after it.
 * - Resume: succeeded and skipped steps are walked past using their stored results and their stored `next`; the first other step runs. A step found `running` (a crash) runs again as the same attempt with
 *   the same key, except an outward one, which fails the Run for a person to check; a `failed` step with a retry time runs as the next attempt once the time has come; a `waiting` step continues as the same attempt.
 * - Sandboxes (test mode, replay) record write and outward steps from the recorded or sample output instead of running them. Reads still run.
 * - Stop is read before every step: a stopped Run does not start another.
 */
export async function drive(
  ctx: RunsCtx,
  runId: string,
  plan: readonly PlanStep[],
  exec: Executor,
  opts: DriveOptions = {},
): Promise<DriveResult> {
  const maxSteps = opts.maxSteps ?? 500;
  const byId = new Map(plan.map((p) => [p.id, p] as const));
  let run = findRun(ctx.db, runId);
  if (!run) raise(ctx, "permission.not_found", "That run is not available.");
  if (!isActive(run.status)) return { status: run.status };
  if (run.status === "waiting") return { status: "waiting" };
  if (run.status === "queued") {
    run.status = "running";
    touch(ctx, run);
  }
  const sandbox = isSandbox(run.kind);
  const replaying = run.kind === "replay";
  const recorded = replaying ? recordedOutputs(ctx.db, runId) : {};
  const outputs: Record<string, unknown> = {};
  let cur: string | undefined = plan[0]?.id;
  let executed = 0;
  let fellBack = false;
  const visited = new Set<string>();
  let lastCur: string | undefined;

  while (cur !== undefined) {
    run = findRun(ctx.db, runId)!;
    if (run.status === "stopped") return { status: "stopped" };
    if (run.status === "waiting") return { status: "waiting" };
    if (!isActive(run.status)) return { status: run.status };
    // a loop enters a step again as `id#2`, `id#3`: its own rows, the definition of `id`
    const base = cur.replace(/#\d+$/, "");
    const step = byId.get(cur) ?? byId.get(base);
    if (!step)
      return failRun(ctx, run, { code: "run.unknown_step", message: `The plan has no step ${cur}.`, step: cur });
    const idx = plan.findIndex((p) => p.id === step.id);
    if (cur !== lastCur && visited.has(cur))
      return failRun(ctx, run, {
        code: "run.cycle",
        message: `The run came back to ${cur}; a loop must enter a step as ${base}#2.`,
        step: cur,
      });
    visited.add(cur);
    lastCur = cur;
    const rows = allSteps(ctx.db, runId).filter((s) => s.step === cur);
    const last = rows[rows.length - 1];

    if (last && (last.state === "succeeded" || last.state === "skipped")) {
      outputs[cur] = parseJson(last.outputJson);
      cur = following(last.nextStep, step, plan, idx);
      continue;
    }
    // Skip before any running row, so a crash cannot send an outward step the milestone already passed.
    if (!last && step.effects === "outward" && milestoneSkip(outputs)) {
      const key = idemKeyFor(runId, cur, 1);
      const output = { skipped: true, reason: "milestone_passed" };
      saveStep(ctx.db, {
        runId,
        step: cur,
        attempt: 1,
        state: "skipped",
        inputRef: `in:${key}`,
        inputJson: logJson(step.input),
        outputRef: `out:${key}`,
        outputJson: logJson(output),
        idemKey: key,
        startedAt: ctx.now(),
        endedAt: ctx.now(),
        traceSpan: newSpanId(),
        ...(step.next !== undefined ? { nextStep: step.next } : {}),
      });
      outputs[cur] = output;
      cur = following(undefined, step, plan, idx);
      continue;
    }
    // before the step has a row: an outward step with a row and no answer counts as one that may have gone out
    if (opts.stopping?.()) return { status: run.status };
    if (executed >= maxSteps)
      return failRun(ctx, run, {
        code: "run.step_cap",
        message: `The run went past ${maxSteps} steps and was stopped.`,
        step: cur,
      });

    let attempt = 1;
    let resumed = false;
    if (last) {
      if (last.state === "failed") {
        if (last.retryAt === undefined)
          return failRun(ctx, run, {
            code: last.error?.code ?? "step.failed",
            message: last.error?.message ?? "The step failed.",
            step: cur,
          });
        attempt = last.attempt + 1;
        const wait = last.retryAt - ctx.now();
        if (wait > 0) {
          if (!opts.sleep) return { status: "running", retryAt: last.retryAt };
          await opts.sleep(wait);
        }
      } else {
        // A step found running was running when the server stopped. An outward act may or may not have left: its key is written after it answers, so running it again could send it twice, and only a
        // person can check (hole 12). Everything else runs again as the same attempt with the same key.
        if (last.state === "running" && step.effects === "outward" && !sandbox) {
          saveStep(ctx.db, {
            ...last,
            state: "failed",
            error: { code: LOST_STEP, message: LOST_STEP_WORDS },
            endedAt: ctx.now(),
          });
          return failRun(ctx, run, { code: LOST_STEP, message: LOST_STEP_WORDS, step: cur });
        }
        attempt = last.attempt;
        resumed = true;
      }
    }
    const key = idemKeyFor(runId, cur, attempt);
    const startedAt = last?.startedAt !== undefined && resumed ? last.startedAt : ctx.now();
    const priorSnap = resumed ? (parseJson(last?.outputJson) as { at?: unknown } | undefined) : undefined;
    const priorAt = typeof priorSnap?.at === "number" ? priorSnap.at : undefined;
    const inputJson = logJson(step.input);
    saveStep(ctx.db, {
      runId,
      step: cur,
      attempt,
      state: "running",
      inputRef: `in:${key}`,
      inputJson,
      idemKey: key,
      startedAt,
      traceSpan: resumed && last?.traceSpan ? last.traceSpan : newSpanId(),
      ...(step.branch !== undefined ? { branch: step.branch } : {}),
      ...(last ? { ord: last.ord } : {}),
    });
    touch(ctx, run);
    executed += 1;

    let result: StepResult;
    const keepGiven = (given: unknown): void => {
      if (given !== undefined) saveStep(ctx.db, { ...rowOf(ctx.db, runId, cur!, attempt), inputJson: logJson(given) });
    };
    try {
      // a host's plan (steps with a catalogue key) is answered by the step runner even in a sandbox: it gives the sample but first refuses an empty required input, as the real call would (a stopped test is not a success)
      const stubbed =
        sandbox &&
        (step.effects === "write" || step.effects === "outward") &&
        (step.key === undefined || step.id in recorded);
      if (stubbed) result = { output: step.id in recorded ? recorded[step.id] : step.sample };
      else {
        if (isAi(step)) await openToAi(ctx, runId);
        result = await exec(step, {
          attempt,
          key,
          ...onceOf(ctx.db, runId, cur),
          input: step.input,
          outputs: { ...outputs },
          sandbox,
          resumed,
          startedAt,
          ...(priorAt !== undefined ? { priorAt } : {}),
        });
      }
      keepGiven(result.given);
    } catch (e) {
      keepGiven((e as { given?: unknown } | null)?.given);
      if (opts.stopping?.() && isKeptForRestart(e)) return { status: "running" }; // its row stays "running", as after a crash
      const c0 = caught(e);
      // a refused input is named in a person's words ("Create a task: choose who it is for."), never "Something in what you entered is not right."
      const c: Caught =
        c0.field && c0.code === "validation.bad_input"
          ? { ...c0, message: `${stepWords(step.key ?? step.id)}: ${missingInput(step.key ?? step.id, c0.field).do}.` }
          : c0;
      const policy = step.retry ?? NO_RETRY;
      run = findRun(ctx.db, runId)!;
      if (waitsForWorkingKey(step, c.code) && !isSandbox(run.kind)) {
        // a lost AI key falls to the backup key once, then the Run waits in Needs you; it never fails silently
        if (opts.backupKey && !fellBack && run.keyUsed !== opts.backupKey) {
          fellBack = true;
          applyKey(ctx, run, {
            step: cur,
            keyUsed: opts.backupKey,
            fellBackFrom: run.keyUsed ?? "unknown",
            reason: c.message,
          });
          saveStep(ctx.db, {
            ...rowOf(ctx.db, runId, cur, attempt),
            state: "failed",
            error: { code: c.code, message: c.message },
            retryAt: ctx.now(),
            endedAt: ctx.now(),
          });
          continue;
        }
        return park(ctx, runId, cur, attempt, { reason: "key", on: "a working key" });
      }
      if (c.reason === "not_scheduling_computer") {
        // a Personal Space on several computers: this computer no longer holds the schedule lease, so the send waits; the computer that does resumes the Run when the wait's time comes
        // (runs.sweep_waits runs only there) and the step runs again with the same key
        return park(ctx, runId, cur, attempt, {
          reason: "background",
          on: "the computer that runs scheduled work",
          wait: { on: { at: ctx.now() + SCHEDULER_WAIT_MS } },
        });
      }
      if (c.reason === "spend_paused") {
        // somebody paused all AI: the step has not run, so the Run waits and goes on when the pause is lifted (looked at every hour as well, should that word be lost)
        return park(ctx, runId, cur, attempt, {
          reason: "background",
          on: "AI to be resumed",
          wait: { on: { event: "spend.resumed", at: ctx.now() + PAUSE_LOOK_MS } },
        });
      }
      if (c.code === "permission.license_required") {
        // no active license: the door refused before anything happened, so the Run keeps its place and goes on when the license is back
        return park(ctx, runId, cur, attempt, {
          reason: "background",
          on: "an active license",
          wait: { on: { event: "license.changed", at: ctx.now() + PAUSE_LOOK_MS } },
        });
      }
      const again = c.retryable && attempt <= policy.max;
      // each try has a key of its own, so the other side cannot tell the second from a new one: an outward act is repeated only when the first certainly did not go out
      if (again && reachesOthers(step) && !sandbox && !c.nothingLeft) {
        const error = { code: LOST_STEP, message: `${c.message} ${MAYBE_GONE_WORDS}` };
        saveStep(ctx.db, { ...rowOf(ctx.db, runId, cur, attempt), state: "failed", error, endedAt: ctx.now() });
        return failRun(ctx, run, { ...error, step: cur });
      }
      if (again) {
        const retryAt = ctx.now() + backoffMs(policy, attempt);
        saveStep(ctx.db, {
          ...rowOf(ctx.db, runId, cur, attempt),
          state: "failed",
          error: { code: c.code, message: c.message },
          retryAt,
          endedAt: ctx.now(),
        });
        continue;
      }
      saveStep(ctx.db, {
        ...rowOf(ctx.db, runId, cur, attempt),
        state: "failed",
        error: { code: c.code, message: c.message },
        endedAt: ctx.now(),
      });
      return failRun(ctx, run, { code: c.code, message: c.message, step: cur });
    }

    run = findRun(ctx.db, runId)!;
    if (result.wait) {
      const snap = result.wait.at !== undefined ? JSON.stringify({ at: result.wait.at }) : undefined;
      const parked = await park(
        ctx,
        runId,
        cur,
        attempt,
        { reason: result.wait.reason, taskId: result.wait.taskId, on: result.wait.on, wait: waitExtras(result.wait) },
        snap,
      );
      if (result.wait.event?.event === "run.child_terminal" && childSettled.delete(runId)) {
        const fresh = findRun(ctx.db, runId);
        if (fresh?.status === "waiting") resumeRun(ctx, fresh, result.wait.reason);
        continue;
      }
      return parked;
    }
    const outputJson = result.output === undefined ? undefined : logJson(result.output);
    saveStep(ctx.db, {
      ...rowOf(ctx.db, runId, cur, attempt),
      state: "succeeded",
      outputRef: `out:${key}`,
      ...(outputJson !== undefined ? { outputJson } : {}),
      ...(result.next !== undefined ? { nextStep: result.next } : {}),
      endedAt: ctx.now(),
    });
    for (const note of result.notes ?? [])
      ctx.db.run(
        "INSERT OR IGNORE INTO runs_step_notes (run_id, step, attempt, note) VALUES (?, ?, ?, ?)",
        runId,
        cur,
        attempt,
        note.slice(0, 500),
      );
    outputs[cur] = result.output;
    cur = following(result.next, step, plan, idx);
  }

  run = findRun(ctx.db, runId)!;
  if (run.status === "stopped") return { status: "stopped" };
  const n = latestSteps(ctx.db, runId).filter((s) => s.state === "succeeded").length;
  await finishRun(ctx, run, "succeeded", {
    summary: opts.summary ? opts.summary(n) : `${n} step${n === 1 ? "" : "s"} done`,
  });
  return { status: "succeeded" };
}

/** Park the Run on this step. A Run that was stopped meanwhile stays stopped, and so does its step. */
async function park(
  ctx: RunsCtx,
  runId: string,
  step: string,
  attempt: number,
  w: Parameters<typeof markWaiting>[2],
  outputJson?: string,
): Promise<DriveResult> {
  const run = findRun(ctx.db, runId)!;
  if (!isActive(run.status)) return { status: run.status };
  saveStep(ctx.db, {
    ...rowOf(ctx.db, runId, step, attempt),
    state: "waiting",
    ...(outputJson ? { outputJson } : {}),
  });
  if (run.status === "waiting") return { status: "waiting" };
  return { status: (await markWaiting(ctx, run, w)).status };
}

/** The parts of a step's wait that the consumers read: what to wake on (`on`), when to give up (`untilAt`) and what cancels it. */
/** The newest missed milestone skips outward steps until a later Wait completes in the future. */
function milestoneSkip(outputs: Record<string, unknown>): boolean {
  let skip = false;
  for (const v of Object.values(outputs)) {
    if (!v || typeof v !== "object") continue;
    const o = v as { missed?: unknown; reason?: unknown; resumedBy?: unknown };
    if (o.missed === true && o.reason === "milestone_passed") skip = true;
    else if (typeof o.resumedBy === "string" && o.missed !== true) skip = false;
  }
  return skip;
}

function waitExtras(w: StepWait): Partial<WaitRow> {
  const on = clean({ event: w.event?.event, filter: w.event?.filter, at: w.at, anchorId: w.anchorId, run: w.runId });
  return clean({
    ...(Object.keys(on).length ? { on } : {}),
    untilAt: w.timeoutAt,
    cancelOn: w.cancelOn && w.cancelOn.length ? w.cancelOn : undefined,
  }) as Partial<WaitRow>;
}
function rowOf(db: Db, runId: string, step: string, attempt: number): StepRow {
  const r = findStep(db, runId, step, attempt);
  if (!r) throw new Error(`step row ${runId}:${step}:${attempt} is missing`);
  return r;
}
async function failRun(
  ctx: RunsCtx,
  run: Run,
  e: { code: string; message: string; step: string },
): Promise<DriveResult> {
  await finishRun(ctx, run, "failed", { summary: e.message, error: e });
  return { status: "failed", failedStep: e.step };
}

/** Runs that were queued or running when the host stopped. The host scheduler calls `recoverRuns` at start; each is driven again from its step log. */
export function interrupted(db: Db): string[] {
  return (
    db.all(
      "SELECT id FROM runs_items WHERE status IN ('queued', 'running') AND deleted_at IS NULL ORDER BY started_at ASC, id ASC",
    ) as { id: string }[]
  ).map((r) => r.id);
}
export type Resolved = { plan: readonly PlanStep[]; exec: Executor; opts?: DriveOptions } | undefined;
export type Resolver = (run: Run) => Resolved | Promise<Resolved>;
export async function recoverRuns(ctx: RunsCtx, resolve: Resolver): Promise<Record<string, DriveResult>> {
  const out: Record<string, DriveResult> = {};
  for (const id of interrupted(ctx.db)) {
    const run = findRun(ctx.db, id)!;
    const r = await resolve(run);
    if (r) out[id] = await drive(ctx, id, r.plan, r.exec, r.opts);
  }
  return out;
}
