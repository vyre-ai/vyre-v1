import { keepOn, dropSteps } from "./keep-on.ts";
import { GO_ON, NOT_AGAIN } from "../../lib/work-rule.ts";
import { keepOnDeps } from "./runtime.ts";
import { answerWhatLackedAI, answerWhatWaited } from "./license-line.ts";
import { ensureExtra } from "./handlers/extra/schema.ts";
import { forgetProject, forgetZones } from "./handlers/cost.ts";
import { noteScriptAnswer } from "./script-host.ts";
import { findAsk, resumeOnAnswer } from "./handlers/checkpoint.ts";
import type { Ask } from "./handlers/checkpoint.ts";
import { followFold } from "./handlers/fold.ts";
import { eraseTables, eraseWhere, tryAll, tryRun } from "../../lib/erase-agent.ts";
import { eraseAgentRecord } from "./erase-agent.ts";
import type { EraseCtx, EraseIn, Footprint } from "../../lib/erase-agent.ts";
// engine module entry (lane L2). The host loads the generated stubs while manifests/engine.ts says `status: 'stub'`; the last engine packet flips it to live
// (host/modules.json, ruling 25) after the contract tests pass against these handlers. Capabilities not listed in `handlers` stay on their stubs until then.
//
// Also here: the runtime that wires the turn engine to this module's SQL (queue, lease, messages, parked tool calls), so a second host that takes a thread over
// with recover() replays the same message bodies, and a tool call held at the Gate parks the turn on its task (turn.waiting) until resume().
import { erase as erasePoints, sweep as sweepPoints } from "./checkpoints.ts";
import { forgetPlacement } from "./placement-cache.ts";
import { forgetProvider } from "./model-health.ts";
import { closeLostTurns, openTurns } from "./lost-turns.ts";
import { createTurnEngine } from "../../agent/src/turn-engine/engine.ts";
import type { EngineOptions, TurnEngine } from "../../agent/src/turn-engine/engine.ts";
import { handlers as table } from "./handlers/index.ts";
import { forgetPicks, picksOf } from "./handlers/control.ts";
import {
  wasParked,
  bindEngine,
  ensure,
  keepForRestart,
  mintEngineId,
  sqlLeases,
  sqlMessages,
  sqlQueue,
  sqlWaits,
} from "./projections.ts";
import type { Db } from "./projections.ts";
import type { Handler } from "../../host/src/invoke.ts";
import { bridgeConsumers, sweepPicks } from "./handlers/bridge.ts";
import { stopCardConsumers } from "./stop-cards.ts";
import { swarmDeps } from "./swarm-deps.ts";
import { answered as swarmAnswered, cancelled as swarmCancelled } from "./swarm.ts";
import { gateResumeConsumers, wasSetAside } from "./handlers/gate-resume.ts";
import { sweepWaits } from "./crew-waits.ts";
import { sweepHandoffs } from "./handoffs.ts";
import { recoverClaimed } from "./left-claims.ts";
import { wakeForPost } from "./forum-wake.ts";
import type { Told } from "./forum-wake.ts";
import { joinQuiet, notePosted } from "./quiet-join.ts";
import { warmApiToolCatalogSliced } from "./api-tools.ts";
import { reconcileAll } from "./handlers/crew.ts";
import { captureConsumers, capturePeriodic } from "./handlers/capture.ts";
import { heartConsumers, heartPeriodic } from "./handlers/hearts.ts";
import { checkGroupAccount } from "./group-account.ts";
import {
  closeNoAccountTasks,
  engineHost,
  ensureRuntime,
  tellShutOut,
  openAs,
  recoverStale,
  wakeHeld,
  setEngineHost,
  wakeAfterUnblock,
} from "./runtime.ts";
import { onTaskEvent, sweepBaton } from "./handlers/task-baton.ts";
import { ownLimitsChanged, raiseFromCard } from "./handlers/spend.ts";
import { cardBack, cardGone, stoppedByCard } from "./handlers/spend-card.ts";
import { onRoutineRun, onRoutineRunStopped } from "./handlers/routine-run.ts";
import { dropHeldWaits, onWaitEnded, startHeldWaits, waitChat } from "./handlers/wait-ended.ts";
import type { WaitEnded } from "./handlers/wait-ended.ts";
import type { RoutineRunEvent } from "./handlers/routine-run.ts";
import { onGoalEvent } from "./handlers/goal-wake.ts";
import { markLostJobs, ownerChanged, resumeAgent, stopAgent, stopAgentIn, stopPerson } from "./handlers/departures.ts";
import type { EngineCtx } from "./projections.ts";
import { installOnConnect } from "./engine-setup.ts";
import { chatOfHold, heldNote, queueHeldNote, REASON } from "./held-notes.ts";
import { inQuotes } from "../../lib/in-quotes.ts";
import { BRIDGE_PREFIX } from "./handlers/bridge.ts";
import { repairOldMateRoles } from "./old-mate-roles.ts";
import { takeCrutchCounts } from "../../lib/crutches.ts";
import { keepWord, setWord, touchWord } from "./word.ts";
import { askedWords, rootAndTyped } from "./handlers/extra/threads.ts";

// Every engine capability first makes sure the runtime exists on a daemon that wired the engine seam (the first call builds it; a daemon without the seam leaves it unbound).
export const handlers: Record<string, Handler> = Object.fromEntries(
  Object.entries(table as unknown as Record<string, Handler>).map(([name, fn]) => [
    name,
    (async (ctx, input) => {
      await ensureRuntime(ctx as never);
      return fn(ctx, input);
    }) as Handler,
  ]),
);

export { nodeCliLauncher, nodeCliReport, nodeFolderBrings } from "./node-cli.ts";

/** The host half arrives here at boot (ruling 31 and 32): the runtime opens real sessions through it. */
export const hostSeams = { setEngineHost };
/** The warm pool the Machines page can empty (host/src/daemon/machine-fix.ts). */
export { openerOf } from "./projections.ts";
// the host clears the sign-in files a crash left behind (host/src/seams/signin-left.ts)
export { leftSignins } from "./left-signins.ts";
// the host binds how a person's sessions on this server stop when they turn subscription sharing off (host/src/daemon/module-ports.ts)
export { bindSandboxStopper } from "./handlers/extra/config.ts";

// The tool catalog (a parse of the generated registry, 176 ms in one stretch) is built in the first idle tick after this module loads, so the first agent turn finds it ready.
setImmediate(() => {
  warmApiToolCatalogSliced().catch(() => {
    /* a turn builds it, as before */
  });
}).unref();

/** The runtime is built at boot, not at the first message, and recovers threads a dead host left mid-turn. */
/** When each answer first looked lost (lost-turns.ts). */
const lostSeen = new Map<string, number>();

export const periodic = {
  /** After a start: a teammate made before roles stopped copying the job's words loses them (old-mate-roles.ts). */
  "engine.old_mate_roles": {
    everyMs: 60_000,
    immediate: true,
    run: (ctx: EngineCtx): Promise<string[]> => repairOldMateRoles(ctx),
  },
  /** A round of its own: what it tells is sent when it returns (lost-turns.ts), so nothing slower that can fail may run after the closing in the same round. */
  "engine.lost_turns": {
    everyMs: 5_000,
    run: (ctx: EngineCtx): void => {
      closeLostTurns(ctx, lostSeen);
    },
  },
  /** Messages left waiting while a small model picks who answers (pick-who.ts): after a stop in the middle, or a hand-over that failed. */
  "engine.pick_waiting": {
    everyMs: 10_000,
    immediate: true,
    run: async (ctx: EngineCtx): Promise<void> => {
      if (await ensureRuntime(ctx)) sweepPicks(ctx);
    },
  },
  "engine.runtime": {
    everyMs: 5_000,
    run: async (ctx: EngineCtx): Promise<void> => {
      const engine = await ensureRuntime(ctx);
      if (!engine) return;
      await recoverStale(ctx, engine);
      await recoverClaimed(ctx, engine);
      await wakeHeld(ctx, engine, ctx.now());
    },
  },
  /** The one sweep of Rewind's points (checkpoints.ts sweep): points older than 14 days go, in every chat, touched or not; stores over their cap are cut; the Space's total is held under its cap. A rewind a restart cut short stays listed with Undo. */
  "engine.checkpoint_sweep": {
    everyMs: 3_600_000,
    run: async (ctx: EngineCtx): Promise<string[]> => {
      const dataDir = engineHost()?.dataDir;
      if (!dataDir) return [];
      const r = await sweepPoints(dataDir, ctx.now());
      return r.pointsDropped + r.storesDropped > 0 ? [`${r.pointsDropped} points, ${r.storesDropped} stores`] : [];
    },
  },
  /** A baton an agent stopped on goes to a person after nudgeMinutes (handlers/task-baton.ts). */
  "engine.task_baton_sweep": {
    everyMs: 60_000,
    run: async (ctx: EngineCtx): Promise<string[]> => {
      const host = engineHost();
      if (!host) return [];
      return sweepBaton(
        ctx,
        { call: host.call, now: () => ctx.now(), ...(host.log ? { log: host.log } : {}) },
        await ensureRuntime(ctx),
      );
    },
  },
  /** How often each patch for a model slip fired (lib/crutches.ts), written to the server log. */
  "engine.crutch_report": {
    everyMs: 3_600_000,
    run: async (ctx: EngineCtx): Promise<string[]> => {
      const counts = takeCrutchCounts();
      if (counts) ctx.log.warn("model slips patched", counts);
      return [];
    },
  },
  /** Messages nobody picks up: tried again, then the lead hears it, then a person (handoffs.ts). */
  "engine.handoffs": {
    everyMs: 30_000,
    run: async (ctx: EngineCtx): Promise<string[]> => {
      const host = engineHost();
      const engine = host && (await ensureRuntime(ctx));
      if (!host || !engine) return [];
      return sweepHandoffs({
        db: ctx.db,
        host,
        now: () => ctx.now(),
        retry: (threadId) => recoverStale(ctx, engine, ["queued", "running", "stopping"], threadId),
      });
    },
  },
  /** An idle agent reads what is new in its project's Forum, within its free time (quiet-join.ts). */
  "engine.quiet_join": {
    everyMs: 600_000,
    run: async (ctx: EngineCtx): Promise<string[]> => {
      const host = engineHost();
      const engine = host && (await ensureRuntime(ctx));
      if (!host || !engine) return [];
      return joinQuiet(
        ctx,
        { call: host.call, ...(host.log ? { log: host.log } : {}) },
        engine,
        async (threadId, person) => {
          await openAs(ctx, threadId, person);
        },
      );
    },
  },
  /** Open steps of agents that nothing else will start: after a restart, and after something ended without telling anybody, as a card nobody answered in time (keep-on.ts). */
  "engine.keep_on": {
    everyMs: 60_000,
    run: async (ctx: EngineCtx): Promise<string[]> => {
      const host = engineHost();
      const engine = host && (await ensureRuntime(ctx));
      if (!host || !engine) return [];
      return keepOn(keepOnDeps(ctx, engine, host));
    },
  },
  /** The checks a crew's lead is waiting on, looked at by the host every 15 s (crew-waits.ts). */
  "engine.crew_waits": {
    everyMs: 15_000,
    run: async (ctx: EngineCtx): Promise<string[]> => {
      const host = engineHost();
      if (!host) return [];
      const ended = await sweepWaits({ db: ctx.db, host, now: () => ctx.now() });
      await reconcileAll(ctx).catch(() => []); // a branch merged or pushed any other way flips its card and its Crew row
      markLostJobs(ctx); // a Job nothing is running for any more says so
      return ended;
    },
  },
  ...capturePeriodic,
  ...heartPeriodic,
};

/** A task reached Done: if it was the Unblock for a turn with no account, wake that agent in that thread. */
/**
 * A consumer that hands work to the engine builds the runtime first. The runtime is built by the first engine call and by a periodic job every few seconds, so a message that arrives
 * before either (the first message after a server restart) would find no engine, be skipped and never get a turn. Building here is the same ensureRuntime the first call makes: once, idempotent.
 */
const withRuntime = <C extends Record<string, { run: (ctx: EngineCtx, event: never) => Promise<unknown> }>>(
  consumers: C,
): C =>
  Object.fromEntries(
    Object.entries(consumers).map(([name, c]) => [
      name,
      {
        ...c,
        run: async (ctx: EngineCtx, event: never): Promise<unknown> => {
          await ensureRuntime(ctx);
          return c.run(ctx, event);
        },
      },
    ]),
  ) as C;
/**
 * Every engine consumer, while the server is stopping its engine: the event is kept for the next start before the consumer does anything (keepForRestart throws the host's kept error, which the hook
 * runner does not count as a try). The host moves a consumer's cursor past any event it answers, so a consumer that answered "no engine" here lost the event for good: a goal's wake-up that arrived
 * while the server shut down was never run (its wake stayed "sent" until the goal's 45-minute retry), a baton, a routine run, an approved hold.
 * The engine stops only after the hook runner has closed (daemon stop): a consumer still running then is past the stop's bound, and the runner drops its answer, so its event is delivered again
 * whatever it returns. The only checks inside a consumer are the ones that guard a write made before it finds no engine (runtime.ts wakeAfterUnblock, departures.ts resumeAgent).
 */
const keptWhileStopping = <C extends Record<string, { run: (ctx: EngineCtx, event: never) => unknown }>>(
  consumers: C,
): C =>
  Object.fromEntries(
    Object.entries(consumers).map(([name, c]) => [
      name,
      {
        ...c,
        run: async (ctx: EngineCtx, event: never): Promise<unknown> => {
          keepForRestart(ctx);
          return c.run(ctx, event);
        },
      },
    ]),
  ) as C;

export const consumers = keptWhileStopping({
  ...withRuntime(bridgeConsumers),
  ...withRuntime(gateResumeConsumers),
  ...captureConsumers,
  ...stopCardConsumers,
  ...heartConsumers,
  /** A post in a project's Forum: a quiet agent of that project may read it (quiet-join.ts), and the agents it names or answers are started (forum-wake.ts). */
  "engine.forum_posted": {
    on: ["forum.posted"],
    run: async (ctx: EngineCtx, event: Parameters<typeof notePosted>[1] & { payload: { postId: string } }): Promise<string[]> => {
      notePosted(ctx, event);
      const { postId, projectId } = event.payload;
      if (!projectId) return [];
      // asked by this consumer's own call: nobody else may ask it (consumers.ts MODULE_PATH_CALL)
      const told = (await ctx.call("host.hook.call.forum.told", { input: { postId } })) as Told | null;
      if (!told) return [];
      const engine = await ensureRuntime(ctx);
      const host = engineHost();
      if (!engine || !host) return [];
      return wakeForPost(ctx, engine, host, waitChat(host, async (threadId, person) => openAs(ctx, threadId, person)), postId, told);
    },
  },
  /** Somebody took an agent out of a thread: what it was doing there stops, as when it is stopped. One that stepped out by itself finishes its turn. */
  "engine.agent_taken_out": {
    on: ["agent.disengaged"],
    run: async (ctx: EngineCtx, event: { payload: { threadId: string; agentId: string; by?: string } }): Promise<void> => {
      const { threadId, agentId, by } = event.payload;
      if (by !== agentId) await stopAgentIn(ctx, await ensureRuntime(ctx), threadId, agentId);
    },
  },
  /** An agent ended or stopped: what it had running stops with it, and a Job follows (running, paused, lost, stopped). */
  "engine.agent_lifecycle": {
    on: ["agent.deleted", "agent.paused", "agent.resumed"],
    run: async (ctx: EngineCtx, event: { name: string; payload: { agentId: string } }): Promise<string[]> => {
      const engine = await ensureRuntime(ctx);
      const id = event.payload.agentId;
      if (event.name === "agent.deleted") {
        dropHeldWaits(ctx, id);
        return stopAgent(ctx, engine, id, "stopped");
      }
      if (event.name === "agent.paused") return stopAgent(ctx, engine, id, "paused");
      const open = async (threadId: string, asker: string): Promise<void> => {
        await openAs(ctx, threadId, asker);
      };
      const woken = await resumeAgent(ctx, engine, id, open);
      const host = engineHost();
      if (!engine || !host) return woken;
      return [...woken, ...(await startHeldWaits(ctx, engine, { ...waitChat(host, open), tellShutOut: tellShutOut(host) }, id))];
    },
  },
  /** A chat was erased for good: the engine's own copy of its words, its queue, waits and per-chat state go with it (F77: an erase left these behind). */
  "engine.thread_erased": {
    on: ["thread.erased"],
    run: async (ctx: EngineCtx, event: { payload: { threadId?: string } }): Promise<string[]> => {
      const id = event.payload.threadId;
      if (typeof id !== "string") return [];
      for (const t of [
        "engine_messages",
        "engine_turn_info",
        "engine_thread_queue",
        "engine_thread_lease",
        "engine_waits",
        "engine_turn_journal",
        "engine_agent_state",
        "engine_unblock",
        "engine_typed_message",
        "engine_pressed_message",
        "engine_word",
        "engine_step_turns",
        "engine_task_baton",
        "engine_reply_outbox",
        "engine_wait_wakes",
        "engine_wait_held",
  "engine_forum_wakes",
        "engine_keep",
        "engine_hearts",
      ])
        tryRun(ctx.db, `DELETE FROM ${t} WHERE thread_id = ?`, id);
      return [id];
    },
  },
  /** A license code was entered, or none is needed any more: what waited for it is answered now (license-line.ts). */
  "engine.license_in": {
    on: ["license.changed"],
    run: async (ctx: EngineCtx, event: { payload: { state: string } }): Promise<string[]> => {
      const h = engineHost();
      if (!h || !["active", "grace", "free"].includes(event.payload.state)) return [];
      // no engine here means no turn ever ran, so nothing waited (and there is no turn table to read)
      if (!(await ensureRuntime(ctx))) return [];
      // a code entered before the first reply: the turn table is made here
      ensureExtra(ctx.db);
      return answerWhatWaited(h.call, ctx.db, ctx.now());
    },
  },
  /** A routine's Run was stopped: the turn it woke stops too, durably (handlers/routine-run.ts onRoutineRunStopped). */
  "engine.run_stopped": {
    on: ["run.stopped"],
    run: async (ctx: EngineCtx, event: { payload: { runId: string } }): Promise<string[]> => {
      const engine = await ensureRuntime(ctx);
      if (!engine) return [];
      return onRoutineRunStopped(
        ctx,
        engine,
        async (threadId, person) => {
          await openAs(ctx, threadId, person);
        },
        event.payload.runId,
      );
    },
  },
  /** An agent's wait ended: it starts again in the chat it was in (handlers/wait-ended.ts). */
  "engine.wait_ended": {
    on: ["run.succeeded", "run.failed", "run.stopped"],
    run: async (ctx: EngineCtx, event: WaitEnded): Promise<string[]> => {
      if (!event.payload.wake) return [];
      const engine = await ensureRuntime(ctx);
      if (!engine) return [];
      const host = engineHost();
      if (!host) return [];
      return onWaitEnded(
        ctx,
        engine,
        { ...waitChat(host, (threadId, personId) => openAs(ctx, threadId, personId)), tellShutOut: tellShutOut(host) },
        event,
      );
    },
  },
  /** A machine was drained, its limits changed, or it ran out of room or has room again: where a chat runs may differ now, so the per-chat placement words are read again (placement-cache.ts). */
  "engine.placement_cache": {
    on: ["machine.changed"],
    run: async (): Promise<void> => {
      forgetPlacement();
    },
  },
  /** What a chat, an agent or a person owned goes, and so do the points of their work folders: a point is a copy of their files (checkpoints.ts erase). */
  "engine.checkpoints_erased": {
    // an agent moved to Trash (agent.deleted) keeps its points: it can come back. The product has no permanent delete for an agent (agents.delete is Trash only; no purge capability or expiry exists), so there is no event to erase on: a trashed agent cannot be told from a missing one by the agents module's reads, so nothing erases its points early: the hourly sweep drops every point after 14 days, which is when its Trash would have to have been emptied for the agent to matter.
    on: ["thread.erased", "member.removed"],
    run: async (
      _ctx: EngineCtx,
      event: { name: string; payload: { threadId?: string; agentId?: string; personId?: string } },
    ): Promise<void> => {
      const dataDir = engineHost()?.dataDir;
      if (!dataDir) return;
      const p = event.payload;
      erasePoints(dataDir, {
        ...(event.name === "thread.erased" && p.threadId ? { threadId: p.threadId } : {}),
        ...(event.name === "member.removed" && p.personId ? { personId: p.personId } : {}),
      });
    },
  },
  /** A person left: nothing goes on running on their word or their account. */
  "engine.person_left": {
    on: ["member.removed"],
    run: async (ctx: EngineCtx, event: { payload: { personId: string } }): Promise<string[]> =>
      stopPerson(ctx, await ensureRuntime(ctx), event.payload.personId),
  },
  /** The Space profile changed (its time zone among it): the months the budget counts in are read again at once. */
  "engine.space_zone": {
    on: ["space.updated"],
    run: async (_ctx: EngineCtx, _event: unknown): Promise<void> => forgetZones(),
  },
  /** The owner of a chat changed: its next turn runs for them. */
  "engine.thread_owner": {
    on: ["thread.updated"],
    run: async (ctx: EngineCtx, event: { payload: { threadId: string; starter?: string } }): Promise<void> => {
      forgetProject(event.payload.threadId); // a chat that moved to another project is read again with its next cost row
      if (event.payload.starter) ownerChanged(await ensureRuntime(ctx), event.payload.threadId, event.payload.starter);
    },
  },
  /** A person or an agent joined a group: say who an agent there could not answer (group-account.ts). */
  "engine.group_account": {
    on: ["channel.member_added", "channel.agent_added"],
    run: async (
      ctx: EngineCtx,
      event: { at?: number; payload: { threadId?: string; channelId?: string; personId?: string } },
    ): Promise<string[]> => {
      // a list of steps written before somebody joined a chat was never judged for them, and the "stopped before" line would name a step to them
      if (event.payload.threadId && !event.payload.channelId) dropSteps(ctx.db, event.payload.threadId, { upTo: event.at ?? ctx.now() });
      const h = engineHost();
      if (!h) return [];
      const p = event.payload;
      const threadId =
        p.threadId ??
        (p.channelId
          ? ((await h.call("channels.get", { channelId: p.channelId })) as { channel: { mainThreadId: string } })
              .channel.mainThreadId
          : undefined);
      return threadId ? checkGroupAccount(h, threadId, p.personId ? [p.personId] : undefined) : [];
    },
  },
  /** An AI account was connected: what was sent before there was one is answered now (license-line.ts). */
  "engine.account_in": {
    on: ["provider.added"],
    run: async (ctx: EngineCtx): Promise<string[]> => {
      const h = engineHost();
      if (!h || !(await ensureRuntime(ctx))) return [];
      ensureExtra(ctx.db);
      return answerWhatLackedAI(h.call, ctx.db, ctx.now());
    },
  },
  "engine.no_account_sweep": {
    on: ["provider.added"],
    run: async (ctx: EngineCtx): Promise<string[]> => closeNoAccountTasks(ctx.db),
  },
  /** A sign-in changed (an AI account connected, removed, re-authorized or its key changed): what was learned about which models that account serves is forgotten, and the next read checks them again (model-health.ts). */
  "engine.model_health_reset": {
    on: ["provider.added", "provider.removed", "provider.updated"],
    run: async (ctx: EngineCtx, event: { payload: { providerId?: string } }): Promise<string[]> => {
      if (event.payload.providerId) forgetProvider(ctx.db, event.payload.providerId);
      return [];
    },
  },
  /** A Claude, Codex or Grok sign-in was connected: Vyre installs that engine on this computer in the background when it is not here, so the first chat does not wait for it (engine-setup.ts). */
  "engine.install_on_connect": {
    on: ["provider.added"],
    run: async (_ctx: EngineCtx, event: { payload: { providerKey?: string } }): Promise<string[]> =>
      installOnConnect(event.payload.providerKey, { ...(engineHost()?.log ? { log: engineHost()!.log! } : {}) }),
  },
  /** The baton of a work task landed on an agent: wake it in the task's thread (handlers/task-baton.ts). */
  "engine.task_baton": {
    on: [
      "task.created",
      "task.assigned",
      "task.transitioned",
      "task.delegated",
      "task.escalated",
      "task.taken",
      "task.released",
      "task.withdrawn",
      "task.ready",
      "task.children_settled",
      "task.updated",
    ],
    run: async (ctx: EngineCtx, event: Parameters<typeof onTaskEvent>[3]): Promise<string[]> => {
      const engine = await ensureRuntime(ctx);
      const host = engineHost();
      if (!engine || !host) return [];
      return onTaskEvent(
        ctx,
        { call: host.call, now: () => ctx.now(), ...(host.log ? { log: host.log } : {}) },
        engine,
        event,
      );
    },
  },
  /** A routine's run started (its time came, or Run Now): its agent acts on the routine's instructions in the routine's chat, for its owner (handlers/routine-run.ts). */
  "engine.routine_run": {
    on: ["agent.routine_run_started"],
    run: async (ctx: EngineCtx, event: RoutineRunEvent): Promise<string[]> => {
      const engine = await ensureRuntime(ctx);
      const host = engineHost();
      if (!engine || !host) return [];
      return onRoutineRun(
        ctx,
        { call: host.call, ...(host.log ? { log: host.log } : {}) },
        engine,
        async (threadId, person) => {
          await openAs(ctx, threadId, person);
        },
        event,
      );
    },
  },
  /** A goal's lead is due a turn in the goal chat, or a paused goal goes on (handlers/goal-wake.ts). */
  "engine.goal_wake": {
    on: ["goal.woken", "goal.resumed", "goal.reported", "goal.status_changed", "goal.updated"],
    run: async (ctx: EngineCtx, event: Parameters<typeof onGoalEvent>[3]): Promise<string[]> => {
      const engine = await ensureRuntime(ctx);
      const host = engineHost();
      if (!engine || !host) return [];
      return onGoalEvent(
        ctx,
        { call: host.call, now: () => ctx.now(), ...(host.log ? { log: host.log } : {}) },
        engine,
        event,
      );
    },
  },
  /** A key an agent asked for in a chat was added or declined: the agent is told in that chat, as the person it asked for, and carries on. */
  "engine.key_request_answered": {
    on: ["vault.request_fulfilled", "vault.request_declined"],
    run: async (
      ctx: EngineCtx,
      event: {
        name: string;
        actor?: string;
        payload: {
          requestId: string;
          name?: string;
          service?: string;
          handle?: string;
          note?: string;
          threadId?: string;
          agentId?: string;
          asker?: string;
        };
      },
    ): Promise<string[]> => {
      const p = event.payload;
      const host = engineHost();
      if (!host || !p.threadId || !p.agentId || !p.asker) return [];
      // somebody else answered: the chat tells the agent, naming them (chat keyAnsweredByOther), so no words appear under the asker's name
      if (!p.service && event.actor?.startsWith("usr_") && event.actor !== p.asker) return [];
      await ensureRuntime(ctx);
      const key = (p.name ?? "")
        .replace(/_+/g, " ")
        .replace(/\s+key$/i, "")
        .trim();
      // the handle names this very item: another one may hold the name (a team key of the same name), and the handle is how the agent reaches it
      // a connect card (b-connect) is answered in the person's own few words: no key, no handle, nothing to explain back
      const text = p.service
        ? event.name === "vault.request_fulfilled"
          ? `${p.service} is connected.`
          : `Not connecting ${p.service} now. Carry on without it.`
        : event.name === "vault.request_fulfilled"
          ? `I added the ${key} key${p.handle ? ` as ${p.handle}` : ""}. Carry on.`
          : `I did not add the ${key} key${p.note ? `: ${p.note}` : "."}`;
      try {
        // a connect card is answered with a quiet line that is no message of the person (it starts the agent's turn all the same); a plain key request keeps its line as the person's own
        if (p.service) await host.call("chat.connect_line", { requestId: p.requestId }, p.asker);
        else
          await host.call(
            "chat.post",
            {
              threadId: p.threadId,
              body: text,
              mentions: [{ kind: "agent", id: p.agentId }],
              idempotencyKey: `${p.requestId}:carry`,
            },
            p.asker,
          );
      } catch (e) {
        host.log?.("the agent was not told its key was answered", {
          requestId: p.requestId,
          error: e instanceof Error ? e.message : String(e),
        });
        return [];
      }
      return [p.requestId];
    },
  },
  /** Access an agent asked for in a chat was approved or declined: the agent is told in that chat, as the person it asked for, and carries on. */
  "engine.access_answered": {
    on: ["access.granted", "access.declined"],
    run: async (
      ctx: EngineCtx,
      event: {
        name: string;
        payload: { requestId: string; requester: string; note?: string; threadId?: string; agentId?: string };
      },
    ): Promise<string[]> => {
      const p = event.payload;
      const host = engineHost();
      if (!host || !p.threadId || !p.agentId) return [];
      await ensureRuntime(ctx);
      const text =
        event.name === "access.granted"
          ? "My access came through. Carry on."
          : `My access was declined${p.note ? `. The reason given: ${inQuotes(p.note, REASON)}.` : "."} ${NOT_AGAIN} ${GO_ON}`;
      try {
        await host.call(
          "chat.post",
          {
            threadId: p.threadId,
            body: text,
            mentions: [{ kind: "agent", id: p.agentId }],
            idempotencyKey: `${p.requestId}:carry`,
          },
          p.requester,
        );
      } catch (e) {
        host.log?.("the agent was not told its access was answered", {
          requestId: p.requestId,
          error: e instanceof Error ? e.message : String(e),
        });
        return [];
      }
      return [p.requestId];
    },
  },
  /**
   * A call an agent's CLI engine made over MCP was held at the Gate and a person answered it (lane l-runson: on the Space's server and on a person's own computer alike). The engine was told at once
   * that the call waits, and its turn ended. Now the agent's next turn starts in the chat the hold names, with a note from Vyre as its input (held-notes.ts): approved and what it gave back, or
   * declined and why. Nothing is posted in the person's name; the chat gets a quiet line ("Approved by Olivia") as the agent's turn status. A turn parked on the hold (an API engine's) resumes by
   * itself and is left alone.
   */
  "engine.hold_answered": {
    on: ["gate.approved", "gate.denied", "gate.expired"],
    run: async (
      ctx: EngineCtx,
      event: {
        name: string;
        payload: {
          taskId?: string;
          holdId?: string;
          capName?: string;
          agentId?: string;
          actingFor?: string;
          askedBy?: { kind?: string; id?: string };
          by?: string;
          note?: string;
          outcome?: string;
        };
      },
    ): Promise<string[]> => {
      const p = event.payload;
      // nobody answered in time: a script waiting on it is told, and nobody is woken. A hold passed on to someone else is still open
      if (event.name === "gate.expired") {
        if (p.outcome === "dropped" && p.taskId)
          noteScriptAnswer(p.taskId, false, undefined, "nobody answered in time");
        return [];
      }
      const host = engineHost();
      const agentId = p.agentId ?? (p.askedBy?.kind === "agent" ? p.askedBy.id : undefined);
      const person = p.actingFor?.startsWith("usr_")
        ? p.actingFor
        : p.askedBy?.kind === "agent" && p.by?.startsWith("usr_")
          ? p.by
          : undefined;
      if (!host || !p.taskId || !p.holdId || !agentId || !person) return [];
      try {
        if (ctx.db.all("SELECT 1 AS x FROM engine_waits WHERE task_id = ?", p.taskId).length > 0) return [];
      } catch {
        /* no parked turns yet */
      }
      // a parked turn's hold whose wait row the resume already removed: that turn continues by itself; a second wake here would start a turn the person's newest message did not open
      if (wasParked(p.taskId) && !wasSetAside(p.taskId)) return [];
      // the note does not say which chat: the people who get it may not be in it
      const threadId = await chatOfHold((cap, i) => host.call(cap, i), p.holdId);
      if (!threadId?.startsWith("thr_")) return [];
      const engine = await ensureRuntime(ctx);
      if (!engine) return [];
      // a turn whose own AI key use was held and is still parked on this hold is resumed by engine.gate_resume, not woken a second time here
      if (engine.parkedOn(p.taskId)) return [];
      const approved = event.name === "gate.approved";
      let by = "a person";
      try {
        const n = (
          (await host.call("access.principals.get", { principal: { kind: "person", id: p.by ?? person } })) as {
            principal?: { name?: unknown };
          }
        ).principal?.name;
        if (typeof n === "string" && n.trim() !== "") by = n.trim();
      } catch {
        /* a person all the same */
      }
      let result: unknown;
      if (approved) {
        try {
          const r = (await host.call("gate.result.take", { holdId: p.holdId })) as {
            found?: boolean;
            result?: unknown;
          };
          if (r.found) result = r.result;
        } catch {
          /* what it gave back is a convenience */
        }
      }
      const goOn = noteScriptAnswer(p.taskId, approved, result, p.note);
      // an agent that runs outside Vyre gets the answer in its own queue (mcp.hold_answered); a turn here would be a second worker with the same answer
      const outside = await host.call("agents.get", { agentId }).then(
        (r) => (r as { agent?: { runtime?: string } } | null)?.agent?.runtime === "outside",
        () => false,
      );
      if (outside) return [];
      queueHeldNote(
        threadId,
        agentId,
        (goOn ? `${goOn}\n` : "") +
          heldNote({
            approved,
            cap: p.capName ?? "call",
            by,
            ...(result !== undefined ? { result } : {}),
            ...(p.note ? { note: p.note } : {}),
          }),
        person,
      );
      if (host.postAs) {
        await Promise.resolve(
          host.postAs(agentId, {
            actingFor: person,
            threadId,
            body: "",
            mentions: [],
            clientId: BRIDGE_PREFIX + mintEngineId("b", ctx.now()).slice(2),
            blocks: [
              {
                type: "turn_status",
                v: 1,
                data: { state: "note", text: `${approved ? "Approved" : "Declined"} by ${by}`, request: p.taskId, by },
              },
            ],
          }),
        ).catch((e: unknown) =>
          host.log?.("the answer to a held call was not shown in the chat", {
            taskId: p.taskId,
            error: e instanceof Error ? e.message : String(e),
          }),
        );
      }
      try {
        await openAs(ctx, threadId, person);
        engine.wake(threadId, agentId, { about: `answer:${p.taskId}`, answers: p.taskId, from: p.actingFor?.startsWith("usr_") ? p.actingFor : "" });
      } catch (e) {
        host.log?.("the agent was not woken after its held call was answered", {
          taskId: p.taskId,
          error: e instanceof Error ? e.message : String(e),
        });
        return [];
      }
      return [p.taskId];
    },
  },
  /**
   * Redaction for AI: an agent asked to read a file in a Redacted folder nobody had reviewed ("Redact before I can read"); the request card goes into the chat it asked in, as the agent, with
   * Open to review. A request with no chat is a Review task for the person (the files module makes it).
   */
  "engine.redact_requested": {
    on: ["file.redact_requested"],
    run: async (
      ctx: EngineCtx,
      event: {
        payload: {
          requestId: string;
          fileId: string;
          name: string;
          agentId?: string;
          actingFor?: string;
          threadId?: string;
        };
      },
    ): Promise<string[]> => {
      const p = event.payload,
        host = engineHost();
      if (!host?.postAs || !p.threadId?.startsWith("thr_") || !p.agentId || !p.actingFor?.startsWith("usr_")) return [];
      await Promise.resolve(
        host.postAs(p.agentId, {
          actingFor: p.actingFor,
          threadId: p.threadId,
          body: "",
          mentions: [],
          clientId: BRIDGE_PREFIX + mintEngineId("b", ctx.now()).slice(2),
          blocks: [
            {
              type: "redact_request",
              v: 1,
              data: { requestId: p.requestId, fileId: p.fileId, name: p.name, agentId: p.agentId, state: "waiting" },
            },
          ],
        }),
      ).catch((e: unknown) =>
        host.log?.("the request to read was not shown in the chat", {
          requestId: p.requestId,
          error: e instanceof Error ? e.message : String(e),
        }),
      );
      return [p.requestId];
    },
  },
  /** Done on a file an agent asked for: the agent's next turn starts in that chat with a note from Vyre, the same wake path as an approved held call. */
  /** A reply chain was folded into its parent thread: the engine's copy of the moved messages is made again in the parent, and what it kept for the old thread is dropped (handlers/fold.ts). */
  "engine.thread_folded": {
    on: ["thread.updated"],
    run: async (ctx: EngineCtx, event: { payload: { threadId?: unknown; fields?: unknown } }): Promise<string[]> => {
      const host = engineHost();
      if (!host) return [];
      return followFold(ctx, host.call, event);
    },
  },
  /** The asker pressed Start on a swarm's card, or it was dismissed (swarm.ts answered). */
  "engine.swarm_answered": {
    on: ["task.transitioned"],
    run: async (ctx: EngineCtx, event: { payload: { taskId?: unknown; to?: unknown } }): Promise<string[]> => {
      const host = engineHost();
      const { taskId, to } = event.payload;
      if (!host || typeof taskId !== "string" || typeof to !== "string") return [];
      ensure(ctx.db);
      const id = await swarmAnswered(swarmDeps(ctx.db, host, () => ctx.now()), { taskId, to });
      return id === null ? [] : [id];
    },
  },
  /** A swarm's helper was cancelled: its place goes to the next one (swarm.ts cancelled). */
  "engine.swarm_cancelled": {
    on: ["turn.cancelled"],
    run: async (ctx: EngineCtx, event: { payload: { threadId?: unknown; by?: unknown } }): Promise<string[]> => {
      const host = engineHost();
      const { threadId, by } = event.payload;
      if (!host || typeof threadId !== "string") return [];
      ensure(ctx.db);
      await swarmCancelled(swarmDeps(ctx.db, host, () => ctx.now()), threadId, typeof by === "string" && by.startsWith("usr_"));
      return [];
    },
  },
  /** The person answered the question a turn parked at its ceiling asked: the turn goes on (handlers/checkpoint.ts). */
  "engine.checkpoint_answered": {
    on: ["task.transitioned"],
    run: async (ctx: EngineCtx, event: { payload: { taskId?: unknown; to?: unknown } }): Promise<string[]> => {
      const host = engineHost();
      if (!host) return [];
      const carryOn = async (ask: Ask): Promise<boolean> => {
        const engine = await ensureRuntime(ctx);
        if (!engine) return false;
        await openAs(ctx, ask.threadId, ask.asker);
        return engine.carryOn(ask.threadId, ask.qseq) !== null;
      };
      return (await resumeOnAnswer(host.call, event, (id) => findAsk(ctx.db, id), carryOn))
        ? [String(event.payload.taskId)]
        : [];
    },
  },
  "engine.redact_ready": {
    on: ["file.redact_ready"],
    run: async (
      ctx: EngineCtx,
      event: {
        payload: {
          requestId: string;
          fileId: string;
          name: string;
          by: string;
          agentId?: string;
          actingFor?: string;
          threadId?: string;
        };
      },
    ): Promise<string[]> => {
      const p = event.payload,
        host = engineHost();
      if (!host || !p.threadId?.startsWith("thr_") || !p.agentId || !p.actingFor?.startsWith("usr_")) return [];
      const engine = await ensureRuntime(ctx);
      if (!engine) return [];
      let by = "a person";
      try {
        const n = (
          (await host.call("access.principals.get", { principal: { kind: "person", id: p.by } })) as {
            principal?: { name?: unknown };
          }
        ).principal?.name;
        if (typeof n === "string" && n.trim() !== "") by = n.trim();
      } catch {
        /* a name is a courtesy */
      }
      queueHeldNote(
        p.threadId,
        p.agentId,
        `${inQuotes(by, 200)} reviewed ${inQuotes(p.name, 200)} (file ${p.fileId}). Read it again now: you get the redacted version, with [REDACTED] where a part is hidden. Do not guess what a redacted part says; if you need it, say so and ask ${inQuotes(by, 200)} to un-redact it.`,
        p.actingFor,
      );
      if (host.postAs) {
        await Promise.resolve(
          host.postAs(p.agentId, {
            actingFor: p.actingFor,
            threadId: p.threadId,
            body: "",
            mentions: [],
            clientId: BRIDGE_PREFIX + mintEngineId("b", ctx.now()).slice(2),
            blocks: [{ type: "turn_status", v: 1, data: { state: "note", text: `Reviewed by ${by}` } }],
          }),
        ).catch((e: unknown) =>
          host.log?.("the review was not shown in the chat", {
            requestId: p.requestId,
            error: e instanceof Error ? e.message : String(e),
          }),
        );
      }
      try {
        await openAs(ctx, p.threadId, p.actingFor);
        engine.wake(p.threadId, p.agentId, { about: `review:${p.requestId}`, from: p.actingFor });
      } catch (e) {
        host.log?.("the agent was not woken after the file was reviewed", {
          requestId: p.requestId,
          error: e instanceof Error ? e.message : String(e),
        });
        return [];
      }
      return [p.requestId];
    },
  },
  /** "Raise once" was pressed on the card of a used-up limit: the limit goes up (handlers/spend.ts). */
  "engine.limit_raised": {
    on: ["task.completed"],
    run: async (ctx: EngineCtx, event: { payload: { taskId: string; movedBy?: { id?: unknown; kind?: unknown } } }): Promise<string[]> =>
      (await raiseFromCard(ctx, event)) ? [event.payload.taskId] : [],
  },
  /** "Stop" was pressed on it: the next answer says so, not that the limit can still be raised there. */
  "engine.limit_stopped": {
    on: ["task.transitioned"],
    run: async (ctx: EngineCtx, event: { payload: { taskId: string; to?: unknown; movedBy?: { id?: unknown; kind?: unknown } } }): Promise<string[]> =>
      event.payload.to === "canceled" && stoppedByCard(ctx, event.payload.taskId, event.payload.movedBy ?? {}) ? [event.payload.taskId] : [],
  },
  /** It was deleted or put away without an answer: the next refused answer asks again. */
  "engine.limit_gone": {
    on: ["task.deleted", "task.archived"],
    run: async (ctx: EngineCtx, event: { payload: { taskId: string } }): Promise<string[]> => (cardGone(ctx, event.payload.taskId) ? [event.payload.taskId] : []),
  },
  "engine.limit_back": {
    on: ["task.restored", "task.unarchived"],
    run: async (ctx: EngineCtx, event: { payload: { taskId: string } }): Promise<string[]> => ((await cardBack(ctx, event.payload.taskId)) ? [event.payload.taskId] : []),
  },
  "engine.own_limit_changed": {
    on: ["agent.config_changed"],
    run: async (ctx: EngineCtx, event: { at?: number; payload: { agentId: string; fields?: unknown } }): Promise<string[]> => {
      if (!Array.isArray(event.payload.fields) || !event.payload.fields.includes("limits")) return [];
      await ownLimitsChanged(ctx, event.payload.agentId, event.at ?? ctx.now());
      return [event.payload.agentId];
    },
  },
  "engine.unblock": {
    on: ["task.completed"],
    run: async (ctx: EngineCtx, event: { payload: { taskId: string; movedBy?: { id: string; kind: string; actingFor?: string } } }): Promise<string[]> =>
      (await wakeAfterUnblock(ctx, event.payload.taskId, event.payload.movedBy)) ? [event.payload.taskId] : [],
  },
});

export interface RuntimeOptions extends Omit<EngineOptions, "queue" | "leases" | "messages" | "waits" | "newId"> {
  /** A turn engine is built with the license rule (hooks with licenseRefusal, as wireHooks gives when the host has the rule) or says so out loud: `dev: true` is for a test rig and a development build. Neither: it will not build. */
  dev?: true;
  db: Db;
}

/** The turn engine on this module's tables. Bind it (bindEngine) so the control handlers reach it. */
export function createEngineRuntime(o: RuntimeOptions): TurnEngine {
  const { db, dev, ...rest } = o;
  if (dev !== true && !o.hooks?.licenseRefusal)
    throw new Error(
      "A turn engine needs the license rule: pass hooks with the license check, or dev: true for a test rig.",
    );
  const now = o.now ?? Date.now;
  return createTurnEngine({
    ...rest,
    queue: sqlQueue(db, now),
    leases: sqlLeases(db),
    messages: sqlMessages(db, now),
    waits: sqlWaits(db),
    newId: (p) => mintEngineId(p, now()),
  });
}

export { bindEngine, sqlLeases, sqlMessages, sqlQueue, sqlWaits };

/** A Gate task was answered: queue the wake that continues the turn parked on it. Null when this host holds no turn parked on that task. */
export function resumeHeld(engine: TurnEngine, taskId: string, approved: boolean): number | null {
  return engine.resume(taskId, { approved });
}

/** Delete an agent for good (F77): what this module holds of it is cleared when the agents module asks (lib/erase-agent.ts). */
const ENGINE_BY_THREAD = [
  "engine_messages",
  "engine_turn_info",
  "engine_thread_queue",
  "engine_thread_lease",
  "engine_waits",
  "engine_turn_journal",
  "engine_agent_state",
  "engine_unblock",
  "engine_typed_message",
  "engine_pressed_message",
  "engine_word",
  "engine_step_turns",
  "engine_task_baton",
  "engine_reply_outbox",
  "engine_wait_wakes",
  "engine_wait_held",
  "engine_forum_wakes",
  "engine_keep",
] as const;
export const hostCalls = {
  /** How many turns of each agent are open, for its Working sign (modules/agents/working-count.ts). */
  "engine.open_turns": openTurns,
  /** For the chat's clean-up of what a colleague picked for somebody else's own agent (modules/chat/handlers/others-picks.ts): what is kept here, and taking the named picks out. */
  "engine.picks_of": picksOf,
  "engine.forget_picks": forgetPicks,
  /** What an agent makes in its turn and that starts it again later (a wait) carries whose word that turn is (word.ts). */
  "engine.keep_word": (ctx: EngineCtx, i: { id: string }): Record<string, never> => {
    ensure(ctx.db);
    if (ctx.principal.kind === "agent" && ctx.thread !== undefined && ctx.turn?.row !== undefined)
      keepWord(ctx.db, { id: i.id, threadId: ctx.thread }, { threadId: ctx.thread, agentId: ctx.principal.id, row: ctx.turn.row }, ctx.now());
    return {};
  },
  /** The words of a goal or a task were saved: whose word the work it starts is (word.ts). */
  "engine.set_word": (ctx: EngineCtx, i: { id: string; threadId?: string; made?: boolean; like?: string }): Record<string, never> => {
    ensure(ctx.db);
    setWord(ctx.db, ctx, i, ctx.now());
    return {};
  },
  /** Something a later wake of these goals and tasks reads was changed: they stay a person's word only when that person changed it (word.ts). */
  "engine.touch_word": (ctx: EngineCtx, i: { ids: string[] }): Record<string, never> => {
    ensure(ctx.db);
    touchWord(ctx.db, ctx, i.ids);
    return {};
  },
  /** The words a running turn goes back to, for the check before a serious step: told to that person only (extra/threads.ts). */
  "engine.words_of": rootAndTyped,
  /** What the person typed to start this turn, for the read gate only. */
  "engine.asked_words": askedWords,
  "engine.erase_agent": eraseTables(
    [
      ["engine_thread_queue", "agent_id"],
      ["engine_waits", "agent_id"],
      ["engine_reply_outbox", "agent_id"],
      ["engine_wait_held", "agent_id"],
      ["engine_forum_wakes", "agent_id"],
      ["engine_keep", "agent_id"],
      ["engine_agent_state", "agent_id"],
      ["engine_unblock", "agent_id"],
      ["engine_crew_job", "agent_id"],
      ["engine_crew_wait", "agent_id"],
      ["engine_paid_ok", "agent_id"],
      ["engine_tool_use", "agent_id"],
      ["engine_own_subagent", "agent_id"],
      ["engine_incidents", "agent_id"],
    ],
    (ctx, i) => {
      // its words as the engine kept them for its turns (the visible messages stay in the chat; this is the engine's own copy)
      if (i.dry === true) return {};
      // the log of what it read, its summaries and the program's sessions, in its own chats and in shared ones
      eraseAgentRecord(ctx.db as Db, i.agentId, (i as { ids?: string[] }).ids ?? []);
      tryRun(ctx.db, `DELETE FROM engine_messages WHERE author_kind = 'agent' AND author_id = ?`, i.agentId);
      // what each of its turns recorded: tools used, switches, context (the tool traces and run records behind its messages; the spend rows in engine_usage stay, they are the Space's totals)
      tryRun(
        ctx.db,
        `DELETE FROM engine_turn_info WHERE turn_id IN (SELECT turn_id FROM engine_usage WHERE agent_id = ?)`,
        i.agentId,
      );
      // the engine's own copy of its one-to-one chats, cleared here as well as by the thread.erased consumer, which can come after the log is cleared of that event
      for (const th of (i as { ids?: string[] }).ids ?? [])
        for (const t of ENGINE_BY_THREAD) tryRun(ctx.db, `DELETE FROM ${t} WHERE thread_id = ?`, th);
      return {};
    },
  ),
};
