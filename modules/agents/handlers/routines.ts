// agents: routines, suggestions, the Agent template and the built-in guide and skills (spec 2.6, 3.2; ARCH 6.10, 7.2).
//   routines.list / routine.save / routine.delete   a routine is the schedule one person set for an agent; only that person sees, edits or deletes it. A message the agent posts because of it
//                                                   carries chat.post `via` { routineOwner } and the label "Sent by <agent> on a routine <person> set" (routineLabel, routineVia).
//   suggestions.list / suggestion.propose / .accept / .dismiss   changes to AGENT.md as diffs; accepted ones are applied through files.save as a version; ones that widen access need an admin
//   template.get / .preview / .apply                the Agent template: add, never remove, never overwrite; changed files become suggestions; try one agent first
//   guide.get / builtin_skills.list                 Vyre's own text, rewritten by app updates
import { skipForLicense } from "../../../lib/license-skip.ts";
import { skillTextFor } from "../../../lib/connect-switch.ts";
import { readFileSync } from "node:fs";
import { newsProblem } from "../../../lib/routine-news.ts";
import { watchOf, watchRef, type Watch } from "../../../lib/watch-ref.ts";
import { maySeeSource, readyToRun, startFired } from "./alarms.ts";
import { forgetSelfPause, isSelfPaused, noteRun } from "../routine-guard.ts";
import { ZONE_PROBLEM, cronProblem, onceProblem, routineZone, tidyCron } from "../../../lib/routine-cron.ts";
import { cannotUse } from "../../../lib/may-use.ts";
import { DEFAULT_AGENT_HOPS } from "../../../lib/route.ts";
import { refusalFor, rightToHand } from "../../../lib/routine-right.ts";
import type { RoutineRight } from "../../../lib/routine-right.ts";
import { tellMissed, tellPaused, withdrawTold } from "../routine-told.ts";
import { askAgain, comesBack, followWake, forgetHanded, hasLostAgent, isAway, isWaiting, keepBack, makeItems, noteSaved, noteWord, passedOn, remember, rightFor, setRunning, standing, stopLost, want, whyNotHold } from "../routine-handed.ts";
import {
  BUILTIN_SKILLS,
  GUIDE_MD,
  GUIDE_VERSION,
  MAX_DIFF,
  MAX_PROMPT,
  TREE_FOLDERS,
  agentBy,
  allAgents,
  allows,
  applyUnifiedDiff,
  askerOf,
  call,
  canSee,
  ensure,
  fingerprint,
  insertSuggestion,
  makeFile,
  makeFolder,
  markRoutineRan,
  messageOf,
  noteRoutineRun,
  meta,
  mintId,
  nextTime,
  onlyLearnedChanged,
  raise,
  routineBy,
  routineOf,
  routineOut,
  setMeta,
  simpleDiff,
  saveFile,
  suggestionBy,
  suggestionOf,
  suggestionOut,
  textOf,
  tolerant,
  visible,
  walkFolder,
} from "../projections.ts";
import type { AgentRec, AgentsCtx, FolderOut, RoutineRec, SuggestionRec } from "../projections.ts";
import { askFor, closeOpen, firedKey, isPast, movedOn, noteStarted, startedAs } from "../routine-fired.ts";
import { applyWake, dropOrphanWake, dropWake, mirrorFromWake, wakeNextAt } from "../routine-wake.ts";
import { ownerAsked, ownerReleased } from "../../../lib/owner-asked.ts";
import { isOwnPress, isTrustedService } from "../../../lib/trust.ts";

type Row = Record<string, unknown>;
const str = (v: unknown): string => (typeof v === "string" ? v : String(v ?? ""));
const together = <T>(db: AgentsCtx["db"], fn: () => T): T => (db.batch ? db.batch(fn) : fn());
/** The time a routine was last started for by its schedule, and the run that made (agents_meta). */
const by = (ctx: AgentsCtx): string => ctx.actingFor ?? ctx.principal.id;

/** The door lets anyone who sees the agent ask, so its owner can always stop a routine; whatever does more is asked here. The server's own calls were cleared before they came. */
const mayOr = (ctx: AgentsCtx, agentId: string, right: RoutineRight): void => {
  if (right === "view" || isTrustedService(ctx.principal)) return;
  if (ctx.authorize({ perm: null, level: right }, { type: "agent", id: agentId }).effect === "deny")
    raise(ctx, "permission.no_grant", refusalFor(right));
};

/** What a person is told when a chat is not theirs: the words the chat itself uses when they try to open it. */
const NOT_YOURS = "That chat does not exist or is not yours to open.";
/** A watcher carries what is said in a chat to its owner, so the chat is asked, at saving and again at every message. A server that cannot ask refuses. */
const sees = async (ctx: AgentsCtx, person: string, type: "thread" | "channel", id: string): Promise<boolean> =>
  ctx.chatSees !== undefined && (await ctx.chatSees(person, { type, id }));

// ---- routines -------------------------------------------------------------------------------------------------------------------------------------------

export async function routinesList(ctx: AgentsCtx, input: { agentId: string }) {
  const a = visible(ctx, input.agentId);
  // Nobody else sees a routine, whatever they may do with the agent: the rows are the asker's own.
  const rows = ctx.db.all(
    "SELECT * FROM agents_routine WHERE agentId = ? AND ownerId = ? ORDER BY createdAt, id",
    a.id,
    askerOf(ctx),
  ) as Row[];
  const home = new Map((ctx.db.all("SELECT routineId, threadId FROM agents_routine_home") as Row[]).map((h) => [str(h["routineId"]), str(h["threadId"])]));
  return {
    routines: rows.map((r) => {
      const answersIn = home.get(str(r["id"]));
      return { ...routineOut(routineBy(ctx.db, str(r["id"])) ?? routineOf(r)), ...(answersIn !== undefined ? { answersIn } : {}) };
    }),
  };
}

export async function routineSave(
  ctx: AgentsCtx,
  input: {
    agentId: string;
    routineId?: string;
    title: string;
    cron?: string;
    /** a one-time alarm: the instant it runs, once, in place of cron */
    at?: number;
    /** the zone the schedule is read in; a change that names none keeps the one it has, a new routine without one is UTC */
    tz?: string;
    prompt: string;
    channelId?: string;
    enabled?: boolean;
    kind?: "schedule" | "watch";
    watch?: Watch;
    idempotencyKey?: string;
  },
) {
  ensure(ctx.db);
  const agent = agentBy(ctx.db, input.agentId);
  if (!agent || !canSee(ctx, agent)) raise(ctx, "validation.bad_input", "That agent does not exist.");
  const kept = input.routineId === undefined ? null : routineBy(ctx.db, input.routineId);
  const right = rightFor(ctx.db, input, kept && kept.ownerId === askerOf(ctx) && kept.agentId === agent.id ? kept : null);
  mayOr(ctx, agent.id, right);
  const title = input.title.trim();
  if (title === "" || title.length > 120)
    raise(ctx, "validation.bad_input", "Give the routine a title of up to 120 characters.");
  const watcher = input.kind === "watch";
  const tz = input.tz ?? (input.routineId === undefined ? undefined : routineBy(ctx.db, input.routineId)?.tz) ?? "UTC";
  const ref = watcher ? watchRef(input.watch) : null;
  if (watcher) {
    const news = input.watch?.on === "happening" ? newsProblem(input.watch.event, input.watch.where) : undefined;
    if (news) raise(ctx, "validation.bad_input", news, { field: "watch" });
    if (!input.watch || ref === null)
      raise(ctx, "validation.bad_input", "A watcher needs what it watches: a channel, a mailbox, the server checks, or something happening.", { field: "watch" });
    const old = input.routineId === undefined ? undefined : routineBy(ctx.db, input.routineId);
    // a person who lost what it watches since can still switch it off
    const switchingOff = input.enabled === false && old?.watchRef === ref;
    if (input.watch.on === "message") {
      // the owner of a watcher can read the channel it watches, or the run it starts would carry words they may not see
      if (ctx.authorize({ perm: null, level: "view" }, { type: "channel", id: ref }).effect !== "allow")
        raise(ctx, "permission.no_grant", "You cannot read that channel, so a watcher cannot listen to it.", { channelId: ref });
      if (!switchingOff && !(await sees(ctx, askerOf(ctx), "channel", ref))) raise(ctx, "validation.not_found", NOT_YOURS);
    } else if (!switchingOff && !(await maySeeSource(ctx, askerOf(ctx), input.watch)))
      raise(ctx, "validation.not_found", input.watch.on === "mail" ? "That mailbox does not exist or is not yours to open." : input.watch.on === "happening" ? "What watch.where names does not exist or is not yours to open." : "There is no such server check, or you cannot see the server checks.");
  } else {
    if (input.watch !== undefined)
      raise(ctx, "validation.bad_input", "Only a watcher names something to watch.", { field: "watch" });
    if (input.tz !== undefined && !routineZone(input.tz)) raise(ctx, "validation.bad_input", ZONE_PROBLEM, { tz: input.tz });
  }
  if (input.at !== undefined) {
    const wrong = onceProblem(input.at, watcher ? "" : input.cron, ctx.now(), input.enabled !== false);
    if (wrong) raise(ctx, "validation.bad_input", wrong, { field: "at" });
  } else if (!watcher) {
    const wrong = cronProblem(input.cron, ctx.now(), input.enabled !== false, tz);
    if (wrong) raise(ctx, "validation.bad_input", wrong, { cron: input.cron });
  }
  if (input.prompt.trim() === "" || input.prompt.length > MAX_PROMPT)
    raise(ctx, "validation.bad_input", `The routine needs a prompt of up to ${MAX_PROMPT} characters.`);
  if (input.channelId !== undefined && !input.channelId.startsWith("chn_"))
    raise(ctx, "validation.bad_input", "That is not a channel.", { channelId: input.channelId });
  // the channel a routine posts into: its owner may use it, or the schedule would put words where they cannot (F47 audit, 14 Nov 2026)
  // asked only when the channel is new or changed: a person who lost the channel since can still pause or edit the routine, and no longer posts there once they save a different one (r-auto2, 14 Nov 2026)
  const owner = askerOf(ctx);
  const saved = input.routineId === undefined ? undefined : routineBy(ctx.db, input.routineId);
  const sameChannel =
    saved !== undefined && saved !== null && saved.ownerId === owner && saved.channelId === (input.channelId ?? null);
  const channelWords = input.channelId === undefined || sameChannel ? null : cannotUse(ctx, "channel", input.channelId);
  if (channelWords) raise(ctx, "permission.no_grant", channelWords, { channelId: input.channelId });
  if (input.channelId !== undefined && !sameChannel && !(await sees(ctx, owner, "channel", input.channelId)))
    raise(ctx, "validation.not_found", NOT_YOURS);
  const now = ctx.now();
  const enabled = input.enabled !== false;
  const runAt = input.at;
  const clock = runAt !== undefined ? { at: runAt } : {};
  const cron = watcher || runAt !== undefined ? "" : tidyCron(input.cron as string);
  let next = enabled && !watcher ? nextTime({ cron, tz, ...(runAt !== undefined ? { runAt } : {}) }, now) : null; // a watcher has no next time: it runs when a message arrives
  let id: string;
  // the wake is built only from the routine ROW the asker has just been checked to own, never from what was sent: someone else's routine, or a routine of another agent, is answered like one that does not exist
  if (input.routineId !== undefined) {
    const mine = routineBy(ctx.db, input.routineId);
    if (!mine || mine.ownerId !== owner || mine.agentId !== agent.id)
      raise(ctx, "validation.bad_input", "That routine does not exist.");
  }
  const wakeOn = enabled && !watcher && next !== null;
  const routineId = input.routineId ?? mintId("rtn", now);
  // starting follows the wake (the wake first); stopping leads it (the row first, below)
  if (wakeOn) {
    await applyWake(ctx, { routineId, agentId: agent.id, ownerId: owner, cron, tz, ...clock, active: true });
    next = (await wakeNextAt(ctx, routineId)) ?? next; // one source of time: the wake's own answer, never a time of the row's own
  }
  if (input.routineId !== undefined) {
    // Someone else's routine is answered like one that does not exist.
    const old = routineBy(ctx.db, input.routineId);
    if (!old || old.ownerId !== owner || old.agentId !== agent.id)
      raise(ctx, "validation.bad_input", "That routine does not exist.");
    const write = (): void =>
      void ctx.db.run(
        "UPDATE agents_routine SET title = ?, cron = ?, runAt = ?, tz = ?, prompt = ?, channelId = ?, enabled = ?, nextRunAt = ?, updatedAt = ? WHERE id = ?",
        title,
        cron,
        runAt ?? null,
        watcher ? null : tz,
        input.prompt,
        input.channelId ?? null,
        enabled ? 1 : 0,
        next,
        now,
        old.id,
      );
    // the same hour in the same zone, still on: a day whose start was cut off stays open. Another hour, or off and on again, gives it up
    if (wakeOn && old.enabled && old.cron === cron && old.runAt === runAt && old.tz === tz && !isSelfPaused(ctx.db, old.id))
      together(ctx.db, () => movedOn(ctx.db, old.id, write));
    else
      together(ctx.db, () => {
        write();
        closeOpen(ctx.db, old.id);
      });
    id = old.id;
    noteSaved(ctx.db, old.id, right);
    forgetSelfPause(ctx.db, old.id); // a person's own save puts it back in their hands
    if (enabled) await withdrawTold(ctx, old.id); // and the item of its pause is no longer true
  } else {
    id = routineId;
    ctx.db.run(
      "INSERT INTO agents_routine (id, agentId, ownerId, title, cron, runAt, tz, prompt, channelId, enabled, nextRunAt, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      id,
      agent.id,
      owner,
      title,
      cron,
      runAt ?? null,
      watcher ? null : tz,
      input.prompt,
      input.channelId ?? null,
      enabled ? 1 : 0,
      next,
      now,
      now,
    );
  }
  if (!wakeOn) await applyWake(ctx, { routineId: id, agentId: agent.id, ownerId: owner, cron, tz, active: false });
  // an alarm (a set time) answers in the chat it was set in; a repeating one, a mail or server watch too, keeps its own, so private mail never lands in a shared chat. Saved with no chat behind the call (the app), it keeps the one it has
  const alarm = input.channelId === undefined && runAt !== undefined;
  if (!alarm) ctx.db.run("DELETE FROM agents_routine_home WHERE routineId = ?", id);
  else if (ctx.thread !== undefined) ctx.db.run("INSERT OR REPLACE INTO agents_routine_home (routineId, threadId) VALUES (?, ?)", id, ctx.thread);
  ctx.db.run("DELETE FROM agents_routine_watch WHERE routineId = ?", id);
  if (watcher)
    ctx.db.run("INSERT INTO agents_routine_watch (routineId, channelId) VALUES (?, ?)", id, ref);
  // who set it: an agent saving it for its person (the person asked their Assistant) is kept, so the routine reads "You, through Assistant" to them and "<Person> (Agent)" to anyone else
  ctx.db.run("DELETE FROM agents_routine_by WHERE routineId = ?", id);
  if (ctx.principal.kind === "agent" && ctx.principal.id !== owner)
    ctx.db.run("INSERT INTO agents_routine_by (routineId, byKind, byId) VALUES (?, 'agent', ?)", id, ctx.principal.id);
  const rec = routineBy(ctx.db, id) as RoutineRec;
  const byHand = isOwnPress(ctx) || ownerReleased(ctx, owner);
  if (byHand || (await ownerAsked(ctx, owner)) !== undefined) noteWord(ctx.db, rec, byHand);
  ctx.emit("agent.routine_changed", agent.id, {
    agentId: agent.id,
    routineId: id,
    op: input.routineId !== undefined ? "updated" : "created",
  });
  return { routine: routineOut(rec) };
}

export async function routineDelete(ctx: AgentsCtx, input: { agentId: string; routineId: string }) {
  ensure(ctx.db);
  const agent = agentBy(ctx.db, input.agentId);
  const r = routineBy(ctx.db, input.routineId);
  if (!agent || !canSee(ctx, agent) || !r || r.agentId !== agent.id || (r.ownerId !== askerOf(ctx) && !(await mayClear(ctx, r))))
    raise(ctx, "validation.not_found", "That routine does not exist.");
  await removeRoutine(ctx, r);
  return { deleted: true };
}

/** A routine whose owner may no longer use the agent is nobody's to run: whoever may change the agent can clear it away. Everybody else's stays theirs. */
const mayClear = async (ctx: AgentsCtx, r: RoutineRec): Promise<boolean> =>
  allows(ctx, null, "edit", "agent", r.agentId) && (await hasLostAgent(ctx, r)) && (await standing(ctx, r.ownerId)) !== "suspended";

/** The caller has checked that this routine may go. */
export async function removeRoutine(ctx: AgentsCtx, r: RoutineRec): Promise<void> {
  ctx.db.run("DELETE FROM agents_routine WHERE id = ?", r.id);
  ctx.db.run("DELETE FROM agents_routine_delegation WHERE routineId = ?", r.id);
  forgetHanded(ctx.db, r.id);
  ctx.db.run("DELETE FROM agents_routine_watch WHERE routineId = ?", r.id);
  ctx.db.run("DELETE FROM agents_routine_by WHERE routineId = ?", r.id);
  ctx.db.run("DELETE FROM agents_routine_word WHERE routineId = ?", r.id);
  ctx.db.run("DELETE FROM agents_routine_home WHERE routineId = ?", r.id);
  ctx.db.run("DELETE FROM agents_routine_last WHERE routineId = ?", r.id);
  ctx.db.run("DELETE FROM agents_meta WHERE key = ?", firedKey(r.id));
  await dropWake(ctx, r.id); // the row went first: nothing new fires even if this is lost (the reconcile cancels the wake)
  ctx.emit("agent.routine_changed", r.agentId, { agentId: r.agentId, routineId: r.id, op: "deleted" });
}

// P-CC_20 (path mapping: the packet owns manifests/agents.ts; the handlers for its two capabilities live here, and the delegation table is appended to migrations/0001_agents.sql).
/** Run now: only the person whose routine it is may ask, and the run starts under them. To anybody else it does not exist, as in the list. The schedule is not moved; only lastRunAt is. */
export async function routineRunNow(
  ctx: AgentsCtx,
  input: { agentId: string; routineId: string; idempotencyKey?: string },
) {
  ensure(ctx.db);
  const agent = agentBy(ctx.db, input.agentId);
  const r = routineBy(ctx.db, input.routineId);
  if (!agent || !canSee(ctx, agent) || !r || r.agentId !== agent.id || r.ownerId !== askerOf(ctx))
    raise(ctx, "validation.not_found", "That routine does not exist.");
  if (agent.paused)
    raise(ctx, "validation.precondition_failed", "This agent is paused: resume it before running a routine.");
  if (isWaiting(ctx.db, r.id)) mayOr(ctx, agent.id, "edit"); // it came back with somebody else's words
  // runs.start declares a key, and call options never reach the input: the key goes in the input. Without the caller's own key it is the routine and the minute.
  const runKey = `routine-run-now:${r.id}:${input.idempotencyKey ?? Math.floor(ctx.now() / 60_000)}`;
  const started = await call<{ runId: string }>(
    ctx,
    "runs.start",
    { idempotencyKey: runKey, kind: "routine", name: r.title, owner: r.ownerId },
    { idempotencyKey: runKey },
  );
  together(ctx.db, () => {
    ctx.db.run("UPDATE agents_routine SET lastRunAt = ?, updatedAt = ? WHERE id = ?", ctx.now(), ctx.now(), r.id);
    noteRoutineRun(ctx.db, r.id, started.runId, ctx.now());
    ctx.emit("agent.routine_run_started", agent.id, {
      agentId: agent.id,
      routineId: r.id,
      runId: started.runId,
      ownerId: r.ownerId,
      requestedBy: by(ctx),
    });
  });
  return { routine: routineOut(routineBy(ctx.db, r.id) as RoutineRec), runId: started.runId };
}

/** How often the server looks for routines that are due. A routine every minute starts within this long after its minute. */
/**
 * A routine's wake made its fire (agents.routine.fire, the server's alone): start the Run, under the routine's owner, with the key the routine has always had (`routine:<id>:<due ms>`, so a retry, a lost
 * answer or an rc.26 build ticking in the same minute makes one Run). It starts nothing, and says why, unless the routine still exists, is on, is not paused or self-paused, belongs to a live agent, and its
 * mirrored next time is the fire's: a wake and a routine that disagree are left for the reconcile to repair, never fired.
 */
export async function routineFire(ctx: AgentsCtx, input: { routineId: string; dueKey: string }) {
  if (!isTrustedService(ctx.principal))
    raise(ctx, "permission.no_grant", "Only the server starts a routine from its schedule.");
  ensure(ctx.db);
  const r = routineBy(ctx.db, input.routineId);
  if (!r) {
    // a wake nobody owns (the routine was deleted between the wake being made and its mapping being written): the first fire that finds nothing ends it, so it never fires for ever
    await dropOrphanWake(ctx, input.routineId);
    return { started: false, why: "That routine is gone." };
  }
  // asked again because the answer was lost: the same run, not a second one
  const before = startedAs(ctx.db, r.id, input.dueKey);
  if (before !== undefined) return { started: true, runId: before };
  if (!r.enabled) return { started: false, why: "The routine is off." };
  if (isSelfPaused(ctx.db, r.id)) return { started: false, why: "The routine paused itself." };
  const watcher = (ctx.db.all("SELECT 1 AS x FROM agents_routine_watch WHERE routineId = ?", r.id) as Row[]).length > 0;
  if (watcher) return { started: false, why: "A watcher runs on messages, not on a clock." };
  // the fire carries the wake's own time. Only a row that somebody else moved PAST it has already started that time (an older build's tick) or gave it up (the person changed the hour): nothing starts twice. A row this server itself
  // brought to the wake's time says nothing about a fire that is still open (routine-fired.ts). A row that is behind the wake (an older build edited it)
  // is not a reason to lose the time: the wake is the clock, and the row takes its time from the wake after the Run starts.
  const due = Number(input.dueKey);
  if (!Number.isFinite(due) || isPast(ctx.db, r.id, due))
    return { started: false, why: "The routine and its schedule do not agree on the time." };
  const now = ctx.now();
  const agent = agentBy(ctx.db, r.agentId);
  if (!agent || agent.paused) {
    markRoutineRan(ctx.db, r.id, now, false); // a paused agent's routine waits for its next time, as it always did
    await mirrorFromWake(ctx, r.id);
    return { started: false, why: "The agent is paused or gone." };
  }
  if (await isAway(ctx, r.ownerId)) {
    markRoutineRan(ctx.db, r.id, now, false); // this time passes, the next one waits for them
    await mirrorFromWake(ctx, r.id);
    return { started: false, why: "Its owner is suspended or gone." };
  }
  // its owner may have lost the agent a moment ago. While access is being re-checked this throws, and the fire is tried again
  if (await hasLostAgent(ctx, r)) {
    await stopLost(ctx, r);
    await makeItems(ctx);
    return { started: false, why: "Its owner may no longer use the agent." };
  }
  if (await skipForLicense(ctx, r.ownerId)) {
    markRoutineRan(ctx.db, r.id, now, false); // its time passes: it is not a failed try, so the routine is never paused for this
    await mirrorFromWake(ctx, r.id);
    return { started: false, why: "There is no active license." };
  }
  const { key, name, owner } = askFor(ctx.db, r, input.dueKey);
  let started: { runId: string };
  try {
    started = await call<{ runId: string }>(
      ctx,
      "runs.start",
      { idempotencyKey: key, kind: "routine", name, owner },
      { idempotencyKey: key },
    );
  } catch (e) {
    // the fire is tried again after its lease (three tries); the third failed try pauses the routine, tells its owner once, and the fire ends failed
    const message = e instanceof Error ? e.message : String(e);
    ctx.log.warn("a routine's Run could not be started", { routineId: r.id, error: message });
    const paused = noteRun(ctx.db, r.id, false, "start_failed", message, now);
    if (paused)
      await tellPaused(ctx, {
        routineId: r.id,
        ownerId: r.ownerId,
        title: paused.title,
        channelId: paused.threadId,
        code: "start_failed",
        at: now,
      });
    throw e;
  }
  // another path (an rc.27 build's tick) may have started this very time while runs.start was answering: the Run is the same by its key, so it is marked and told once, by whoever moved the time first
  if (startedAs(ctx.db, r.id, input.dueKey) !== undefined || isPast(ctx.db, r.id, due))
    return { started: true, runId: started.runId };
  // one save, with the event the server still owes (host/src/daemon/owed-events.ts): a stop leaves the time as it was, or the start whole
  together(ctx.db, () => {
    movedOn(ctx.db, r.id, () => markRoutineRan(ctx.db, r.id, now));
    noteRoutineRun(ctx.db, r.id, started.runId, now);
    noteStarted(ctx.db, r.id, input.dueKey, started.runId);
    ctx.emit("agent.routine_run_started", agent.id, {
      agentId: agent.id,
      routineId: r.id,
      runId: started.runId,
      ownerId: r.ownerId,
      requestedBy: "schedule",
    });
  });
  await mirrorFromWake(ctx, r.id); // the wake went on when it made this fire: its time is the routine's next time
  await tellMissed(ctx, { id: r.id, title: r.title, channelId: r.channelId ?? null, cron: r.cron, tz: r.tz }, due, now);
  return { started: true, runId: started.runId };
}

const WHY: Record<string, string> = {
  cannot_use_agent: "cannot use this agent",
  cannot_read_channel: "cannot read the channel it posts to",
  agent_missing: "cannot reach this agent",
};

/** A routine runs on its owner's account, so it goes only to someone who may use its agent and read its channel (scheduler.can_hold, one answer for every hand-over). Says why not. */
async function mustBeAbleToHold(ctx: AgentsCtx, r: RoutineRec, person: string): Promise<void> {
  const reasons = await whyNotHold(ctx, r, person);
  if (reasons.length === 0) return;
  if (reasons.includes("not_in_space")) raise(ctx, "validation.not_found", "That person is not in this Space.");
  raise(
    ctx,
    "validation.precondition_failed",
    `That person ${reasons.map((x) => WHY[x] ?? x).join(" and ")}, so they cannot take this routine.`,
    { reasons },
  );
}

/** Delegate: the owner hands a routine to another person (they become its owner) or another agent (it runs on that agent); `undo` hands it back. */
export async function routineDelegate(
  ctx: AgentsCtx,
  input: { agentId: string; routineId: string; to?: { kind: "person" | "agent"; id: string }; undo?: boolean },
) {
  ensure(ctx.db);
  const agent = agentBy(ctx.db, input.agentId);
  const r = routineBy(ctx.db, input.routineId);
  if (!agent || !canSee(ctx, agent) || !r || r.agentId !== agent.id || r.ownerId !== askerOf(ctx))
    raise(ctx, "validation.not_found", "That routine does not exist.");
  mayOr(ctx, agent.id, rightToHand(input));
  const now = ctx.now();
  if (input.undo === true) {
    if (input.to !== undefined)
      raise(ctx, "validation.bad_input", "Undo takes no new owner: it hands the routine back.");
    const d = (ctx.db.all("SELECT * FROM agents_routine_delegation WHERE routineId = ?", r.id) as Row[])[0];
    if (!d)
      raise(ctx, "validation.precondition_failed", "This routine has not been handed on, so there is nothing to undo.");
    const fromOwner = String(d["fromOwnerId"]);
    const fromAgent = String(d["fromAgentId"]);
    if (!agentBy(ctx.db, fromAgent)) raise(ctx, "validation.precondition_failed", "The agent it came from is gone, so it cannot go back.");
    const reasons = await whyNotHold(ctx, r, fromOwner, fromAgent);
    if (reasons.includes("not_in_space"))
      raise(ctx, "validation.precondition_failed", "The person it came from is no longer in this Space, so it cannot go back.");
    const mayRun = reasons.length === 0;
    const sameOwner = fromOwner === r.ownerId;
    const back = comesBack(ctx.db, r, sameOwner, allows(ctx, null, "edit", "agent", fromAgent));
    const on = back.enabled && mayRun;
    together(ctx.db, () => {
      ctx.db.run("UPDATE agents_routine SET ownerId = ?, agentId = ?, updatedAt = ? WHERE id = ?", fromOwner, fromAgent, now, r.id);
      ctx.db.run("DELETE FROM agents_routine_delegation WHERE routineId = ?", r.id);
      keepBack(ctx.db, r.id, back);
      if (back.waiting || (back.enabled && !mayRun)) want(ctx, r.id, fromOwner, sameOwner ? undefined : r.ownerId);
      else ctx.db.run("UPDATE agents_routine_ask SET state = 'drop' WHERE routineId = ?", r.id);
    });
    if (on !== r.enabled || !sameOwner) await setRunning(ctx, r.id, on);
    else await followWake(ctx, r.id);
    ctx.emit("agent.routine_delegated", fromAgent, {
      agentId: fromAgent,
      routineId: r.id,
      from: r.ownerId,
      to: fromOwner,
      undo: true,
    });
    ctx.emit("agent.routine_changed", fromAgent, { agentId: fromAgent, routineId: r.id, op: "updated" });
    return { routine: routineOut(routineBy(ctx.db, r.id) as RoutineRec), previousOwnerId: r.ownerId };
  }
  const to = input.to;
  if (!to || to.id.trim() === "") raise(ctx, "validation.bad_input", "Say who gets the routine.");
  let ownerId = r.ownerId;
  let agentId = r.agentId;
  if (to.kind === "person") {
    if (to.id === r.ownerId) raise(ctx, "validation.bad_input", "You already own this routine.");
    await mustBeAbleToHold(ctx, r, to.id);
    const watched = r.watchRef === undefined ? undefined : watchOf(r.watchRef);
    if (watched && !(watched.on === "message" ? await sees(ctx, to.id, "channel", r.watchRef!) : await maySeeSource(ctx, to.id, watched)))
      raise(ctx, "validation.precondition_failed", watched.on === "message" ? "That person cannot read the channel it watches, so they cannot take this routine." : "That person cannot see what it watches, so they cannot take this routine.");
    ownerId = to.id;
  } else {
    const target = agentBy(ctx.db, to.id);
    if (!target || !canSee(ctx, target)) raise(ctx, "validation.not_found", "That agent does not exist.");
    mayOr(ctx, target.id, "edit"); // it becomes that agent's work
    if (target.id === r.agentId) raise(ctx, "validation.bad_input", "The routine already runs on that agent.");
    agentId = target.id;
  }
  // a second hand-over keeps the ORIGINAL owner and agent, so one Undo always goes all the way back
  const prior = (ctx.db.all("SELECT * FROM agents_routine_delegation WHERE routineId = ?", r.id) as Row[])[0];
  if (!prior) remember(ctx.db, r);
  ctx.db.run(
    "INSERT OR REPLACE INTO agents_routine_delegation (routineId, fromOwnerId, fromAgentId, toKind, toId, at) VALUES (?, ?, ?, ?, ?, ?)",
    r.id,
    prior ? String(prior["fromOwnerId"]) : r.ownerId,
    prior ? String(prior["fromAgentId"]) : r.agentId,
    to.kind,
    to.id,
    now,
  );
  ctx.db.run(
    "UPDATE agents_routine SET ownerId = ?, agentId = ?, updatedAt = ? WHERE id = ?",
    ownerId,
    agentId,
    now,
    r.id,
  );
  // a new owner has not read it yet: it waits, off, for their own press
  if (to.kind === "agent") askAgain(ctx, r.id);
  else {
    passedOn(ctx.db, r.id);
    want(ctx, r.id, ownerId, r.ownerId);
    await setRunning(ctx, r.id, false);
    await withdrawTold(ctx, r.id);
  }
  ctx.emit("agent.routine_delegated", agentId, { agentId, routineId: r.id, from: r.ownerId, to: ownerId, undo: false });
  ctx.emit("agent.routine_changed", agentId, { agentId, routineId: r.id, op: "updated" });
  return { routine: routineOut(routineBy(ctx.db, r.id) as RoutineRec), previousOwnerId: r.ownerId };
}

// ---- suggestions ---------------------------------------------------------------------------------------------------------------------------------------------

/** A diff that gives an agent more room: a line that overrides VYRE.md. Only an admin accepts one. */
export const diffWidens = (diffOrText: string): boolean =>
  /^\+?\s*Override:/m.test(
    diffOrText
      .split("\n")
      .filter((l) => !l.startsWith("-") && !l.startsWith("---"))
      .join("\n"),
  );

export async function suggestionsList(
  ctx: AgentsCtx,
  input: {
    agentId?: string;
    kind?: "agent_md" | "template";
    state?: Array<"open" | "accepted" | "dismissed">;
    cursor?: string;
    limit?: number;
  },
) {
  ensure(ctx.db);
  const rows = (ctx.db.all("SELECT * FROM agents_suggestion ORDER BY proposedAt DESC, id") as Row[])
    .map(suggestionOf)
    .filter(
      (s) =>
        (input.agentId === undefined || s.agentId === input.agentId) &&
        (input.kind === undefined || s.kind === input.kind) &&
        (!input.state || input.state.includes(s.state)),
    )
    .filter((s) => {
      const a = agentBy(ctx.db, s.agentId);
      return a !== null && canSee(ctx, a);
    });
  const offset = input.cursor !== undefined && /^\d+$/.test(input.cursor) ? Number(input.cursor) : 0;
  const limit = input.limit ?? 100;
  return {
    suggestions: rows.slice(offset, offset + limit).map(suggestionOut),
    ...(offset + limit < rows.length ? { next: String(offset + limit) } : {}),
    total: rows.length,
  };
}

export async function suggestionPropose(
  ctx: AgentsCtx,
  input: { agentId: string; file?: string; diff: string; reason?: string; idempotencyKey?: string },
) {
  const a = visible(ctx, input.agentId, "validation.bad_input");
  const file = input.file ?? "AGENT.md";
  if (file !== "AGENT.md")
    raise(ctx, "validation.bad_input", "Only AGENT.md takes suggestions; agent.toml is the owner's to write.");
  if (input.diff.trim() === "" || input.diff.length > MAX_DIFF)
    raise(ctx, "validation.bad_input", `A suggestion is a diff of up to ${MAX_DIFF} characters.`);
  if (a.agentMdFileId === undefined) raise(ctx, "validation.bad_input", "This agent has no AGENT.md yet.");
  const current = await textOf(ctx, a.agentMdFileId);
  const after = applyUnifiedDiff(current, input.diff);
  if (after === null)
    raise(
      ctx,
      "validation.bad_input",
      "The diff does not apply to the AGENT.md as it is now. Read the file again and propose against that.",
    );
  if (after.split("\n").length > 151)
    raise(ctx, "validation.bad_input", "AGENT.md stays under 150 lines; this change would make it longer.");
  const now = ctx.now();
  const s: SuggestionRec = {
    id: mintId("sug", now),
    agentId: a.id,
    kind: "agent_md",
    file,
    diff: input.diff,
    widening: diffWidens(input.diff),
    state: "open",
    proposedBy: by(ctx),
    proposedAt: now,
    after,
    ...(input.reason !== undefined && input.reason.trim() !== "" ? { reason: input.reason.trim() } : {}),
  };
  insertSuggestion(ctx.db, s);
  ctx.emit("agent.suggestion_proposed", a.id, { suggestionId: s.id, agentId: a.id, kind: s.kind, by: s.proposedBy });
  // The agent keeps its own Learned section: a change of its own AGENT.md that touches only that last section, and loosens nothing, applies at once as a version. Every other change waits
  // for review as before. A save that Files refuses (a lint error, no grant) leaves the suggestion open for a person, so nothing is lost. Files raises file.version_added, and the
  // config watch turns that into agent.config_changed, so this capability emits nothing beyond what it declares.
  if (ctx.principal.id === a.id && !s.widening && onlyLearnedChanged(current, after)) {
    try {
      await saveFile(ctx, a.agentMdFileId, after, `Learned${s.reason ? `: ${s.reason}` : ""}`);
      ctx.db.run(
        "UPDATE agents_suggestion SET state = ?, resolvedBy = ?, resolvedAt = ? WHERE id = ?",
        "accepted",
        a.id,
        ctx.now(),
        s.id,
      );
      return { suggestion: suggestionOut(suggestionBy(ctx.db, s.id) as SuggestionRec) };
    } catch (e) {
      ctx.log.warn("agents: a Learned line could not be saved and waits for review", {
        agent: a.id,
        error: e instanceof Error ? e.message.slice(0, 200) : "error",
      });
    }
  }
  return { suggestion: suggestionOut(s) };
}

/** Write a guidance file through files.save (snapshot, lint, version); any other file of the agent through files.write. */
async function writeText(ctx: AgentsCtx, fileId: string, path: string, text: string, reason: string): Promise<string> {
  const name = path.split("/").pop() as string;
  const guidance =
    name === "AGENT.md" ||
    name === "agent.toml" ||
    name === "VYRE.md" ||
    (path.split("/").includes("routines") && /\.(md|txt)$/i.test(name));
  if (guidance) return (await saveFile(ctx, fileId, text, reason)).versionId;
  const r = await call<{ versionId?: string }>(ctx, "files.write", { fileId, content: { text }, reason });
  return r.versionId ?? "";
}

/** The file of an agent at a relative path, by walking its folder. */
async function fileAt(ctx: AgentsCtx, a: AgentRec, path: string): Promise<string | undefined> {
  if (path === "AGENT.md") return a.agentMdFileId;
  if (path === "agent.toml") return a.tomlFileId;
  if (a.folderId === undefined) return undefined;
  return (await walkFolder(ctx, a.folderId)).find((e) => e.kind === "file" && e.path === path)?.id;
}

async function resolve(ctx: AgentsCtx, s: SuggestionRec, accepted: boolean): Promise<SuggestionRec> {
  const now = ctx.now();
  ctx.db.run(
    "UPDATE agents_suggestion SET state = ?, resolvedBy = ?, resolvedAt = ? WHERE id = ?",
    accepted ? "accepted" : "dismissed",
    by(ctx),
    now,
    s.id,
  );
  return suggestionBy(ctx.db, s.id) as SuggestionRec;
}

export async function suggestionAccept(ctx: AgentsCtx, input: { suggestionId: string }) {
  ensure(ctx.db);
  const s = suggestionBy(ctx.db, input.suggestionId);
  const a = s ? agentBy(ctx.db, s.agentId) : null;
  if (!s || !a || !canSee(ctx, a)) raise(ctx, "validation.bad_input", "That suggestion does not exist.");
  // Shown to the owner and the editors only; everyone else could only suggest.
  if (!allows(ctx, null, "edit", "agent", a.id))
    raise(
      ctx,
      "validation.precondition_failed",
      `Only ${a.ownerId} or someone who can edit this agent accepts a suggestion. You can suggest.`,
    );
  if (s.state !== "open") raise(ctx, "validation.precondition_failed", `This suggestion was already ${s.state}.`);
  if (s.widening && !allows(ctx, "agents.manage", "manage", "space", null))
    raise(
      ctx,
      "validation.precondition_failed",
      "This change gives the agent more room than the Space file allows. A Space admin has to accept it.",
      { taskId: s.taskId ?? null },
    );
  const fileId = await fileAt(ctx, a, s.file);
  if (fileId === undefined)
    raise(ctx, "validation.precondition_failed", `${s.file} is not in this agent's folder any more.`);
  // The file may have changed since it was suggested: the diff is applied to the file as it is now, or not at all.
  const current = await textOf(ctx, fileId);
  const next = s.kind === "template" ? (s.after ?? null) : applyUnifiedDiff(current, s.diff);
  if (next === null)
    raise(ctx, "validation.precondition_failed", `${s.file} changed since this was suggested. Ask for it again.`);
  const versionId = await writeText(
    ctx,
    fileId,
    s.file,
    next,
    `Accepted a suggestion${s.reason ? `: ${s.reason}` : ""}`,
  );
  const done = await resolve(ctx, s, true);
  ctx.emit("agent.suggestion_resolved", a.id, { suggestionId: s.id, agentId: a.id, accepted: true, by: by(ctx) });
  ctx.emit("agent.config_changed", a.id, {
    agentId: a.id,
    fields: [s.file],
    ...(versionId !== "" ? { versionId } : {}),
    by: by(ctx),
  });
  return { suggestion: suggestionOut(done) };
}

export async function suggestionDismiss(ctx: AgentsCtx, input: { suggestionId: string }) {
  ensure(ctx.db);
  const s = suggestionBy(ctx.db, input.suggestionId);
  const a = s ? agentBy(ctx.db, s.agentId) : null;
  if (!s || !a || !canSee(ctx, a)) raise(ctx, "validation.bad_input", "That suggestion does not exist.");
  if (!allows(ctx, null, "edit", "agent", a.id))
    raise(ctx, "permission.no_grant", "You can read this agent but not change it.");
  if (s.state !== "open") return { suggestion: suggestionOut(s) };
  const done = await resolve(ctx, s, false);
  ctx.emit("agent.suggestion_resolved", a.id, { suggestionId: s.id, agentId: a.id, accepted: false, by: by(ctx) });
  return { suggestion: suggestionOut(done) };
}

// ---- the Agent template -------------------------------------------------------------------------------------------------------------------------------

export interface TemplateItem {
  path: string;
  kind: "folder" | "file";
  /** starter: made with the agent and the agent's from then on. app: Vyre's text, rewritten by updates. shared: the Space's file; a changed one reaches an agent as a suggestion. */
  mode: "starter" | "app" | "shared";
  text?: string;
}
export interface Template {
  items: TemplateItem[];
  fingerprint: string;
}

const STARTERS: readonly TemplateItem[] = [
  {
    path: "memory/MAP.md",
    kind: "file",
    mode: "starter",
    text: "# Map\n\nWhat this agent knows and where it lives. Keep it under 200 lines.\n",
  },
  { path: ".vyre/guide.md", kind: "file", mode: "app", text: GUIDE_MD },
];

/** The built-in tree and files, with whatever the Space's "Agent template" folder adds or changes. agent.toml is never part of it: the owner writes that. */
export async function readTemplate(ctx: AgentsCtx): Promise<Template> {
  const items = new Map<string, TemplateItem>();
  for (const f of TREE_FOLDERS) items.set(f, { path: f, kind: "folder", mode: "starter" });
  for (const i of STARTERS) items.set(i.path, i);
  const found = await tolerant<{ folders?: FolderOut[] }>(
    ctx,
    "files.folder.search",
    { q: "Agent template", scope: "folders", limit: 20 },
    {},
  );
  const home = (found.folders ?? []).find(
    (f) => f.name === "Agent template" && (f.parentId === undefined || f.path === "Agent template"),
  );
  if (home) {
    try {
      for (const e of await walkFolder(ctx, home.folderId, 300)) {
        if (e.path === "agent.toml") continue;
        if (e.kind === "folder") {
          items.set(e.path, { path: e.path, kind: "folder", mode: "starter" });
          continue;
        }
        const text = (await call<{ text?: string }>(ctx, "files.read", { fileId: e.id, as: "text" })).text ?? "";
        items.set(e.path, {
          path: e.path,
          kind: "file",
          mode: e.path === "AGENT.md" ? "starter" : e.path === ".vyre/guide.md" ? "app" : "shared",
          text,
        });
      }
    } catch (e) {
      ctx.log.warn("agents: the Agent template could not be read in full", { error: messageOf(e).slice(0, 200) });
    }
  }
  const list = [...items.values()].sort((a, b) => a.path.localeCompare(b.path));
  return {
    items: list,
    fingerprint: fingerprint(list.map((i) => `${i.kind}:${i.mode}:${i.path}:${i.text ?? ""}`).join("\n")),
  };
}

/** The template's version: 1 at first, one more every time its contents change. */
export async function templateVersion(ctx: AgentsCtx, t?: Template): Promise<number> {
  ensure(ctx.db);
  const tpl = t ?? (await readTemplate(ctx));
  const stored = Number(meta(ctx.db, "template.version") ?? "0");
  const fp = meta(ctx.db, "template.fp");
  if (stored === 0) {
    setMeta(ctx.db, "template.version", "1");
    setMeta(ctx.db, "template.fp", tpl.fingerprint);
    return 1;
  }
  if (fp !== tpl.fingerprint) {
    setMeta(ctx.db, "template.version", String(stored + 1));
    setMeta(ctx.db, "template.fp", tpl.fingerprint);
    return stored + 1;
  }
  return stored;
}

async function modeOf(ctx: AgentsCtx): Promise<"suggest" | "new_only" | "off"> {
  const r = await tolerant<{ row?: { value?: unknown } }>(ctx, "settings.get", { key: "agents.template_mode" }, {});
  const v = r.row?.value;
  return v === "new_only" || v === "off" ? v : "suggest";
}

interface AgentPlan {
  agent: AgentRec;
  folders: string[];
  files: TemplateItem[];
  refresh: Array<{ item: TemplateItem; fileId: string }>;
  suggestions: Array<{ item: TemplateItem; fileId: string; before: string; widening: boolean }>;
  /** path -> folder id, for placing what is added */
  folderIds: Map<string, string>;
}

/** What the template would do to one agent: folders and files it lacks (added), Vyre's own text that is out of date (rewritten), the Space's files that differ (suggested). Nothing is removed. */
async function planFor(ctx: AgentsCtx, a: AgentRec, t: Template): Promise<AgentPlan> {
  const plan: AgentPlan = { agent: a, folders: [], files: [], refresh: [], suggestions: [], folderIds: new Map() };
  if (a.folderId === undefined) return plan;
  plan.folderIds.set("", a.folderId);
  const have = new Map((await walkFolder(ctx, a.folderId)).map((e) => [e.path, e] as const));
  for (const [p, e] of have) if (e.kind === "folder") plan.folderIds.set(p, e.id);
  for (const item of t.items) {
    const there = have.get(item.path);
    if (item.kind === "folder") {
      if (!there) plan.folders.push(item.path);
      continue;
    }
    if (item.path === "AGENT.md" || item.path === "agent.toml") continue;
    if (!there) {
      plan.files.push(item);
      continue;
    }
    if (item.mode === "starter") continue;
    const text = await textOf(ctx, there.id);
    if (text === (item.text ?? "")) continue;
    if (item.mode === "app") plan.refresh.push({ item, fileId: there.id });
    else
      plan.suggestions.push({
        item,
        fileId: there.id,
        before: text,
        widening: diffWidens(simpleDiff(item.path, text, item.text ?? "")),
      });
  }
  plan.folders.sort((x, y) => x.split("/").length - y.split("/").length || x.localeCompare(y));
  return plan;
}

function scopeAgents(ctx: AgentsCtx, input: { scope: "all" | "one"; agentId?: string }): AgentRec[] {
  ensure(ctx.db);
  if (input.scope === "one") {
    if (input.agentId === undefined) raise(ctx, "validation.bad_input", "Say which agent to try the template on.");
    return [visible(ctx, input.agentId, "validation.bad_input")];
  }
  return allAgents(ctx.db);
}

export async function templateGet(ctx: AgentsCtx, _input: Record<string, never>) {
  ensure(ctx.db);
  const t = await readTemplate(ctx);
  return {
    version: await templateVersion(ctx, t),
    files: t.items.filter((i) => i.kind === "file").map((i) => i.path),
    mode: await modeOf(ctx),
    agents: allAgents(ctx.db).length,
  };
}

export async function templatePreview(ctx: AgentsCtx, input: { scope: "all" | "one"; agentId?: string }) {
  const agents = scopeAgents(ctx, input);
  const t = await readTemplate(ctx);
  await templateVersion(ctx, t);
  let foldersAdded = 0,
    filesAdded = 0,
    suggestions = 0,
    widening = 0;
  for (const a of agents) {
    const p = await planFor(ctx, a, t);
    foldersAdded += p.folders.length;
    filesAdded += p.files.length;
    suggestions += p.suggestions.length;
    widening += p.suggestions.filter((s) => s.widening).length;
  }
  return { agents: agents.length, foldersAdded, filesAdded, suggestions, widening };
}

export async function templateApply(ctx: AgentsCtx, input: { scope: "all" | "one"; agentId?: string }) {
  const mode = await modeOf(ctx);
  if (mode === "off") raise(ctx, "validation.bad_input", "The Agent template is switched off for this Space.");
  if (mode === "new_only" && input.scope === "all")
    raise(
      ctx,
      "validation.bad_input",
      "This Space gives the template to new agents only. Switch the mode to Suggest to apply it to the ones that exist.",
    );
  const agents = scopeAgents(ctx, input);
  const t = await readTemplate(ctx);
  const version = await templateVersion(ctx, t);
  const now = ctx.now();
  const made: string[] = [];
  let applied = 0,
    widening = 0;
  for (const a of agents) {
    const p = await planFor(ctx, a, t);
    for (const path of p.folders) {
      const parts = path.split("/");
      const parent = p.folderIds.get(parts.slice(0, -1).join("/"));
      if (parent === undefined) continue;
      p.folderIds.set(
        path,
        (
          await makeFolder(
            ctx,
            parent,
            parts[parts.length - 1] as string,
            `agents:${a.id}:template:${version}:folder:${path}`,
          )
        ).folderId,
      );
    }
    for (const f of p.files) {
      const parts = f.path.split("/");
      const parent = p.folderIds.get(parts.slice(0, -1).join("/"));
      if (parent !== undefined)
        await makeFile(
          ctx,
          parent,
          parts[parts.length - 1] as string,
          f.text ?? "",
          `agents:${a.id}:template:${version}:file:${f.path}`,
        );
    }
    for (const r of p.refresh) await writeText(ctx, r.fileId, r.item.path, r.item.text ?? "", "Vyre updated its guide");
    for (const s of p.suggestions) {
      const diff = simpleDiff(s.item.path, s.before, s.item.text ?? "");
      const dupe = (
        ctx.db.all(
          "SELECT id FROM agents_suggestion WHERE agentId = ? AND file = ? AND state = 'open' AND afterText = ?",
          a.id,
          s.item.path,
          s.item.text ?? "",
        ) as Row[]
      )[0];
      if (dupe) continue;
      const id = mintId("sug", now);
      insertSuggestion(ctx.db, {
        id,
        agentId: a.id,
        kind: "template",
        file: s.item.path,
        diff,
        reason: "The Agent template changed",
        widening: s.widening,
        state: "open",
        proposedBy: by(ctx),
        proposedAt: now,
        after: s.item.text ?? "",
      });
      made.push(id);
      if (s.widening) widening++;
    }
    ctx.db.run("UPDATE agents_agent SET templateVersion = ?, updatedAt = ? WHERE id = ?", version, now, a.id);
    applied++;
  }
  // Widening suggestions wait for a Space admin: one task says so, and every one of them points at it.
  let taskId: string | undefined;
  if (widening > 0) {
    const task = await tolerant<{ task?: { id?: string } }>(
      ctx,
      "tasks.create",
      {
        kind: "approve",
        title: `Review ${widening} Agent template ${widening === 1 ? "change" : "changes"} that give agents more room`,
        summary: "Accepting one lets an agent do something its own files did not allow.",
        assigned: { kind: "role", id: "admin" },
      },
      {},
    );
    taskId = task.task?.id;
    if (taskId !== undefined)
      for (const id of made)
        ctx.db.run("UPDATE agents_suggestion SET taskId = ? WHERE id = ? AND widening = 1", taskId, id);
  }
  ctx.emit("agent.template_applied", input.scope === "one" ? (input.agentId as string) : "all", {
    scope: input.scope === "one" ? `one:${input.agentId}` : "all",
    agents: applied,
    suggestions: made.length,
    by: by(ctx),
  });
  return { applied, suggestions: made.length, ...(taskId !== undefined ? { taskId } : {}) };
}

// ---- Vyre's own text ----------------------------------------------------------------------------------------------------------------------------------

export async function guideGet(_ctx: AgentsCtx, _input: Record<string, never>) {
  return { version: GUIDE_VERSION, path: ".vyre/guide.md" as const, body: GUIDE_MD };
}

/** A built-in skill (agent/skills/<name>/SKILL.md, the open SKILL.md format) by name: its description and its text without the front matter. */
export async function builtinSkillGet(ctx: AgentsCtx, input: { name: string }) {
  if (!/^[a-z][a-z0-9-]{0,63}$/.test(input.name))
    raise(ctx, "validation.not_found", "There is no such built-in skill.", { name: input.name });
  let text: string;
  try {
    text = skillTextFor(
      input.name,
      readFileSync(new URL(`../../../agent/skills/${input.name}/SKILL.md`, import.meta.url), "utf8"),
    );
  } catch {
    raise(ctx, "validation.not_found", "There is no such built-in skill.", { name: input.name });
  }
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
  const front = m?.[1] ?? "";
  return {
    name: input.name,
    description: /^description:\s*(.+)$/m.exec(front)?.[1]?.trim() ?? "",
    body: m ? text.slice(m[0].length) : text,
  };
}

export async function builtinSkillsList(_ctx: AgentsCtx, _input: Record<string, never>) {
  return { skills: BUILTIN_SKILLS.map((s) => ({ ...s })) };
}

// ---- watchers ----

/** The Policies setting engine.agent_hops, as modules/chat reads it. */
async function agentHops(ctx: AgentsCtx): Promise<number> {
  const out = await tolerant<{ row?: { value?: unknown } }>(ctx, "settings.get", { key: "engine.agent_hops" }, {});
  const v = out.row?.value;
  return typeof v === "number" && Number.isInteger(v) && v >= 1 ? v : DEFAULT_AGENT_HOPS;
}

/** A message was posted: every enabled watcher on that thread's channel starts one run under its owner. A message the watcher's own agent wrote, or one an agent wrote on a routine, never fires it. */
export async function onMessageReceived(
  ctx: AgentsCtx,
  event: { payload: { messageId: string; threadId: string; author: { kind: string; id: string }; depth?: number; via?: string } },
): Promise<string[]> {
  ensure(ctx.db);
  const p = event.payload;
  const watchers = ctx.db.all("SELECT routineId, channelId FROM agents_routine_watch") as Row[];
  if (watchers.length === 0) return [];
  const t = await tolerant<{ thread?: { channelId?: string } }>(ctx, "threads.get", { threadId: p.threadId }, {});
  const channel = t.thread?.channelId;
  if (!channel) return [];
  // Agents have answered each other as often as a chat allows before a person writes (chat.post refuses one more): a watcher that started now would be paid for and never shown, and its turn would set the others off again
  if ((p.depth ?? 0) > 0 && (p.depth ?? 0) >= (await agentHops(ctx))) return [];
  const fired: string[] = [];
  for (const w of watchers) {
    if (str(w["channelId"]) !== channel) continue;
    const ready = await readyToRun(ctx, str(w["routineId"]));
    if (!ready) continue;
    const { r } = ready;
    if ((p.author.kind === "agent" && p.author.id === r.agentId) || p.via !== undefined) continue; // no loop: an agent's own words and routine messages do not wake a watcher
    // asked about the very chat the message is in: a side chat of a channel can be narrower than the channel
    if (!(await sees(ctx, r.ownerId, "thread", p.threadId))) continue;
    // the run carries what woke it, so the agent answers that message in that thread
    const runId = await startFired(ctx, ready, `watch:${r.id}:${p.messageId}`, `watch:${p.messageId}`, {
      threadId: p.threadId,
      trigger: { messageId: p.messageId, threadId: p.threadId, channelId: channel },
    });
    if (runId) fired.push(runId);
  }
  return fired;
}
