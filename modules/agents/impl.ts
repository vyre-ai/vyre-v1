// agents module entry (lane L2). The host loads the generated stubs while host/modules.json says `status: 'stub'` and this file once it says `live` (ruling 25).
// Also here: what the module reads from the event log. `consumers` lists, by name, the events each one reads and what it does with one; the host runs them after commit, at least once, so each is safe to repeat.
import { lookClaim, lookDue, lookUnclaim } from "./handlers/look.ts";
import { isHostService } from "../../lib/trust.ts";
import { tryAll, tryRun } from "../../lib/erase-agent.ts";
import { onTrashed, runErase, sweepExpired } from "./handlers/erase.ts";
import { freshStartPass } from "./handlers/fresh-start-run.ts";
import { unseatErasedOnce } from "./handlers/unseat-erased.ts";
import { followGrant } from "./handlers/install.ts";
import type { Handler } from "../../host/src/invoke.ts";
import { handlers as table } from "./handlers/index.ts";
import { askToTurnOn, readOldNames, turnOnFromCard } from "./handlers/old-names.ts";
import { ASKED_ELSEWHERE_CODE } from "../../lib/asked-elsewhere.ts";
import { OWNER_LEFT } from "../../lib/agent-home.ts";
import {
  announceNames,
  announcePrivacy,
  onClientRemoved,
  onFileVersion,
  onDisplayNameChanged,
  onPersonLeft,
  onTurn,
  renameOldAssistants,
  restoreAgentFiles,
  retire,
  upgradeStarterAgentMd,
} from "./handlers/crud.ts";
import { onMessageReceived, removeRoutine } from "./handlers/routines.ts";
import { onAlarm, onNews } from "./handlers/alarms.ts";
import { NEWS_EVENTS } from "../../lib/routine-news.ts";
import { makeItems, onAskPressed, passedOn, setRunning, stopEveryLost, want, wordOf } from "./routine-handed.ts";
import { followLeft, onLeftPressed } from "./left-behind.ts";
import { settleWorking } from "./working-count.ts";
import { memoryGuideConsumers } from "./memory-guide.ts";
import type {
  FileVersionEvent,
  PersonLeftEvent,
  SettingChangedEvent,
  TurnEvent,
} from "./handlers/crud.ts";
import { agentBy, agentOf, askerOf, isPrivateAgent, nextRun, noteRoutineOutcome, routineBy } from "./projections.ts";
import { afterResume, reconcileWakes } from "./routine-wake.ts";
import { noteRun, resumeSelfPaused } from "./routine-guard.ts";
import { tellPaused, withdrawTold } from "./routine-told.ts";
import type { AgentsCtx } from "./projections.ts";
import { accountMayHaveArrived, kindReader } from "../../lib/account-arrival.ts";
import { setPluginsHost } from "./handlers/plugins.ts";
import type { Ctx } from "../../packages/contracts/src/ctx.ts";

/** Routines that came back by themselves: the wake follows the row, the wake's time becomes the row's, and the item of the pause is withdrawn. */
async function resumed(ctx: AgentsCtx, ids: string[]): Promise<string[]> {
  for (const id of ids) {
    await afterResume(ctx, id);
    await withdrawTold(ctx, id);
  }
  return ids;
}

export const handlers: Record<string, Handler> = table as unknown as Record<string, Handler>;

/** How each agent that counts too many open turns looked last time, per Space. */
const workingSeen = new Map<string, Map<string, string>>();

export const periodic = {
  "agents.working_count": {
    everyMs: 15_000,
    run: (ctx: AgentsCtx): Promise<string[]> => {
      const seen = workingSeen.get(ctx.space) ?? new Map<string, string>();
      workingSeen.set(ctx.space, seen);
      return settleWorking(ctx, seen);
    },
  },
  /** The boot check: right after start, then every 15 seconds, each agent's AGENT.md and agent.toml are in its folder; a missing one is put back from the agent record (P-L5_30). */
  "agents.agent_files": {
    everyMs: 15_000,
    immediate: true,
    run: (ctx: AgentsCtx): Promise<string[]> => restoreAgentFiles(ctx),
  },
  /** Once at boot (it repeats every 15 minutes in case the people list was not ready at boot; once renamed nothing matches): an assistant still called "<First> Assistant" becomes "<First>’s Assistant"; one the person renamed is left alone. */
  "agents.assistant_names": {
    everyMs: 15 * 60_000,
    immediate: true,
    run: (ctx: AgentsCtx): Promise<string[]> => renameOldAssistants(ctx),
  },
  /** At boot and every 15 minutes: an AGENT.md that is still the untouched old nine-line starter gets today's default as a new version; an edited one is never touched. */
  /** At boot and hourly: a private agent made before access learnt of privacy is announced once (agent.privacy_set). */
  "agents.privacy": {
    everyMs: 60 * 60_000,
    immediate: true,
    run: (ctx: AgentsCtx): Promise<string[]> => announcePrivacy(ctx),
  },
  /** At boot and every 15 minutes: an agent whose access principal carries an older name is told its current one (agent.renamed). */
  "agents.names_to_access": {
    everyMs: 15 * 60_000,
    immediate: true,
    run: (ctx: AgentsCtx): Promise<string[]> => announceNames(ctx),
  },
  /** At boot and every 15 minutes: tool names written the 1.0 way are read as the tools they meant, and what needs the owner's yes is asked once. */
  "agents.old_tool_names": {
    everyMs: 15 * 60_000,
    immediate: true,
    run: (ctx: AgentsCtx): Promise<string[]> => readOldNames(ctx),
  },
  "agents.agent_md_upgrade": {
    everyMs: 15 * 60_000,
    immediate: true,
    run: (ctx: AgentsCtx): Promise<string[]> => upgradeStarterAgentMd(ctx),
  },
  /** The wake table's net: every routine's wake is brought to what the routine row wants (a routine saved before the table gets one at its stored next time, exactly), and a wake whose routine is gone is cancelled. */
  "agents.routines_wake_sync": {
    everyMs: 30_000,
    immediate: true,
    run: (ctx: AgentsCtx): Promise<string[]> => reconcileWakes(ctx),
  },
  /** Every minute, for what an event did not say: a routine whose owner may no longer use its agent is switched off, and items that are owed are made (routine-handed.ts). */
  "agents.routines_lost": {
    everyMs: 60_000,
    immediate: true,
    run: (ctx: AgentsCtx): Promise<string[]> => stopEveryLost(ctx),
  },
  /** Every minute: the questions about agents that lost their person follow who is here now, and what could not be done is tried again (left-behind.ts). */
  "agents.left_behind": {
    everyMs: 60_000,
    immediate: true,
    run: (ctx: AgentsCtx): Promise<void> => followLeft(ctx),
  },
};

/** Deleting for good (F77): every few seconds the job of each agent being erased moves on (a restart picks it up where it stopped), and an agent Trash has kept long enough is started. */
export const erasePeriodic = {
  "agents.erase_job": {
    everyMs: 3_000,
    immediate: true,
    run: async (ctx: AgentsCtx): Promise<string[]> => {
      await freshStartPass(ctx);
      await sweepExpired(ctx);
      const erased = await runErase(ctx);
      // last: a chat that will not answer keeps no erase waiting
      await unseatErasedOnce(ctx);
      return erased;
    },
  },
};
Object.assign(periodic, erasePeriodic);

export { restoreAgentFiles };

/** The host's half for plugins (host/src/seams/plugins.ts): fetching a marketplace or a plugin as a map of text files. */
export const hostSeams = { setPluginsHost };

export const consumers = {
  /** An agent went to Trash: the people who have a chat with it or their own folder on its computer are told, with the day it will be erased (F77). */
  "agents.trashed_notice": {
    on: ["agent.deleted"],
    run: (ctx: AgentsCtx, event: Parameters<typeof onTrashed>[1]): Promise<string[]> => onTrashed(ctx, event),
  },
  /** A grant on a skill changed in access (the shared Share sheet): agents' grants and people's cards follow (handlers/install.ts). */
  "agents.skill_grants": {
    on: ["grant.created", "grant.revoked"],
    async run(ctx: Ctx, event: { name: string; payload: Record<string, unknown> }): Promise<void> {
      followGrant(ctx as never, event as never);
    },
  },
  ...memoryGuideConsumers,
  /** A new agent or owner, or a changed or restored settings file, may list 1.0 names: the owner is asked then, not at the next quarter hour. */
  "agents.tools_ask": {
    on: ["agent.created", "agent.config_changed", "agent.owner_changed"],
    run: (ctx: AgentsCtx): Promise<void> => askToTurnOn(ctx),
  },
  /** The owner's Done on "Turn on your agents' tools?". */
  "agents.tools_turned_on": {
    on: ["task.transitioned", "task.completed"],
    run: (ctx: AgentsCtx, event: { name: string; payload: Record<string, unknown> }): Promise<string[]> => turnOnFromCard(ctx, event),
  },
  /** A routine was handed on, handed back or saved: its owner's item is made, or taken back when it is no longer true. */
  "agents.routine_items": {
    on: ["agent.routine_delegated", "agent.routine_changed"],
    run: (ctx: AgentsCtx): Promise<void> => makeItems(ctx),
  },
  /** The owner's press on that item: switch it on, or delete it. */
  "agents.routine_ask": {
    on: ["task.transitioned", "task.completed"],
    run: (ctx: AgentsCtx, event: { name: string; payload: Record<string, unknown> }): Promise<string[]> =>
      onAskPressed(ctx, event, (r) => removeRoutine(ctx, r)),
  },
  /** Who takes over an agent that lost its person: the press of the Space's owner, then of the person they chose. */
  "agents.left_ask": {
    on: ["task.transitioned", "task.completed"],
    run: (ctx: AgentsCtx, event: { name: string; payload: Record<string, unknown> }): Promise<string[]> => onLeftPressed(ctx, event),
  },
  /** Rights moved: whoever lost an agent has no running routine on it. */
  "agents.routines_access": {
    on: ["access.changed", "agent.owner_changed", "agent.privacy_set"],
    run: (ctx: AgentsCtx): Promise<string[]> => stopEveryLost(ctx),
  },
  /** A routine's run ended (the engine finishes it when the agent's turn ends): the routine's Last run says how it went. */
  "agents.routine_outcome": {
    on: ["run.succeeded", "run.failed", "run.stopped"],
    run: async (
      ctx: AgentsCtx,
      event: { name: string; payload: { runId?: string; code?: string; message?: string } },
    ): Promise<string[]> => {
      const runId = event.payload.runId;
      if (!runId) return [];
      const ids = noteRoutineOutcome(
        ctx.db,
        runId,
        event.name === "run.succeeded" ? "succeeded" : event.name === "run.failed" ? "failed" : "stopped",
        ctx.now(),
      );
      if (event.name === "run.stopped") return ids;
      for (const id of ids) {
        // a Run that went well: the Needs-you item of an earlier pause is no longer true
        if (event.name === "run.succeeded") await withdrawTold(ctx, id);
        // three failures in a row for one reason: the routine pauses itself; its owner gets one item and its chat one line (routine-told.ts)
        const at = ctx.now();
        const code = String(event.payload.code ?? "run.failed");
        // it waits for a person's answer to an earlier request: slow, not broken, so it never pauses the routine
        if (code === ASKED_ELSEWHERE_CODE) continue;
        const paused = noteRun(
          ctx.db,
          id,
          event.name === "run.succeeded",
          code,
          String(event.payload.message ?? ""),
          at,
        );
        if (!paused) continue;
        ctx.log.warn("a routine paused itself after repeated failed runs", { routineId: id, reason: paused.reason });
        const owner = routineBy(ctx.db, id)?.ownerId;
        if (owner)
          await tellPaused(ctx, {
            routineId: id,
            ownerId: owner,
            title: paused.title,
            channelId: paused.threadId,
            code,
            at,
          });
      }
      return ids;
    },
  },
  /** The cause may be gone: a sign-in or key was saved again. Routines that paused themselves start again (a routine that fails again pauses again after three runs). */
  "agents.routine_resume": {
    on: ["vault.item_updated", "vault.item_created", "provider.added", "engine.subscription_share_changed"],
    run: async (ctx: AgentsCtx, event?: { name: string; payload?: Record<string, unknown> }): Promise<string[]> =>
      event?.name !== undefined && !(await accountMayHaveArrived(event, kindReader(ctx.call)))
        ? []
        : resumed(ctx, resumeSelfPaused(ctx.db, ctx.now(), nextRun)),
  },
  /** The Vault opened on this computer and the turn it kept waiting ran: the agent works again, so its routines that paused themselves start again (a sign-in saved later does the same through the consumer above). */
  "agents.routine_resume_on_turn": {
    on: ["turn.completed"],
    run: async (ctx: AgentsCtx, event: { payload: { agentId?: string } }): Promise<string[]> =>
      event.payload.agentId ? resumed(ctx, resumeSelfPaused(ctx.db, ctx.now(), nextRun, event.payload.agentId)) : [],
  },
  /** A person left or was removed: their assistant goes with them, what was not handed on pauses and their routines stop. */
  "agents.person_left": {
    on: ["member.removed"],
    run: (ctx: AgentsCtx, event: PersonLeftEvent): Promise<string[]> => onPersonLeft(ctx, event),
  },
  /** Somebody's outside app was removed in Console, by them or by an admin: its agent ends with it. */
  "agents.client_removed": {
    on: ["mcp.client_removed"],
    run: (ctx: AgentsCtx, event: Parameters<typeof onClientRemoved>[1]): Promise<string[]> => onClientRemoved(ctx, event),
  },
  /** A person changed their display name: an assistant still wearing the default for the old name follows to the new one. */
  "agents.assistant_rename": {
    on: ["settings.changed"],
    run: (ctx: AgentsCtx, event: SettingChangedEvent): Promise<string[]> => onDisplayNameChanged(ctx, event),
  },
  /** A person saved agent.toml or AGENT.md in Files: a text that passes becomes what the next run uses, one that does not raises agent.config_error and the last good version keeps running. */
  "agents.config_watch": {
    on: ["file.version_added"],
    run: (ctx: AgentsCtx, event: FileVersionEvent): Promise<string[]> => onFileVersion(ctx, event),
  },
  /** The engine's turns keep the status honest: Working while a turn runs, Awake for two minutes after. */
  /** A message was posted: a watcher on that channel starts a run under its owner (P-CC_34). */
  "agents.watchers": {
    on: ["message.received"],
    run: (ctx: AgentsCtx, event: Parameters<typeof onMessageReceived>[1]): Promise<string[]> =>
      onMessageReceived(ctx, event),
  },
  /** Mail arrived or a server check went down: an alarm set for it starts a run under its owner. */
  "agents.alarms": {
    on: ["mail.received", "health.changed"],
    run: (ctx: AgentsCtx, event: Parameters<typeof onAlarm>[1]): Promise<string[]> => onAlarm(ctx, event),
  },
  /** Something happened that a watcher waits for (a file, a record, a task): it starts a run under its owner. */
  "agents.news": {
    on: NEWS_EVENTS,
    run: (ctx: AgentsCtx, event: Parameters<typeof onNews>[1]): Promise<string[]> => onNews(ctx, event),
  },
  "agents.turn_started": {
    on: ["turn.started"],
    run: async (ctx: AgentsCtx, event: TurnEvent): Promise<void> => {
      onTurn(ctx, "started", event);
    },
  },
  "agents.turn_ended": {
    on: ["turn.completed", "turn.failed", "turn.cancelled"],
    run: async (ctx: AgentsCtx, event: TurnEvent): Promise<void> => {
      onTurn(ctx, "ended", event);
    },
  },
};

export {
  askerOf,
  markRoutineRan,
  routineLabel,
  routineVia,
  BUILTIN_SKILLS,
  CREATE_AGENT_SKILL,
  createAgentPlan,
} from "./projections.ts";
export { readTemplate, templateVersion } from "./handlers/routines.ts";

/**
 * Host calls for the removal wizard (members.owned, host/src/seams/people.ts): what a person owns here and what happens to it. The host runs them with this module's ctx, so no other module reads these tables.
 * `owned_by` answers { <kind>: { count, sample } }; `reassign_owned` applies one wizard action to one kind and answers how many things it touched.
 */
type Row = Record<string, unknown>;
const rows = (ctx: Ctx, sql: string, ...a: unknown[]): Row[] => tryAll(ctx.db, sql, ...a);
const kept = (r: Row[], type: string, title: string) => ({
  count: r.length,
  sample: r.slice(0, 5).map((x) => ({ type, id: String(x["id"]), title: String(x[title] ?? x["id"]) })),
  ids: r.slice(0, 500).map((x) => String(x["id"])),
});
/** A private assistant and an app's agent end with their person (agents.person_left): neither is ever listed or handed on. Takes the person. */
const HANDED_ON = `"ownerId" = ? AND "deletedAt" IS NULL AND "kind" <> 'assistant' AND "runtime" <> 'outside'`;
export interface HandedAgent {
  agentId: string;
  folderId: string;
  name: string;
  kind: string;
  runtime: string;
  paused: boolean;
  madeFor?: string;
  /** the chat it was made in, when a chat made it */
  chatId?: string;
}
/** what says whose an agent is, from its row */
const homeOf = (r: Row): Omit<HandedAgent, "name" | "paused"> => {
  const madeFor = r["projectId"] ?? r["threadId"];
  return {
    agentId: String(r["id"]),
    folderId: String(r["folderId"]),
    kind: String(r["kind"]),
    runtime: String(r["runtime"]),
    ...(typeof madeFor === "string" ? { madeFor } : {}),
    ...(typeof r["threadId"] === "string" ? { chatId: r["threadId"] } : {}),
  };
};
export const hostCalls = {
  /** The morning message of the daily look: handlers/look.ts and host/src/seams/cos-morning.ts. */
  "agents.look_due": (ctx: Ctx) => lookDue(ctx as unknown as AgentsCtx),
  "agents.look_claim": (ctx: Ctx, i: { personId: string }) => lookClaim(ctx as unknown as AgentsCtx, i),
  "agents.look_unclaim": (ctx: Ctx, i: { personId: string }) => lookUnclaim(ctx as unknown as AgentsCtx, i),
  /** every agent's name and chosen voice, for a huddle's room: an agent has one voice whoever asks, so this is not the caller's list */
  "agents.voices": (ctx: Ctx): { id: string; name: string; voice?: string }[] =>
    rows(ctx, `SELECT "id", "name", "voice" FROM agents_agent WHERE "deletedAt" IS NULL ORDER BY "createdAt", "id"`).map((r) => ({ id: String(r["id"]), name: String(r["name"]), ...(r["voice"] ? { voice: String(r["voice"]) } : {}) })),
  /** The chat this alarm was set in, told to its owner only. */
  "agents.routine_set_in": (ctx: Ctx, i: { routineId: string }): { threadId?: string } => {
    const r = rows(ctx, `SELECT h."threadId" FROM agents_routine_home h JOIN agents_routine r ON r."id" = h."routineId" WHERE h."routineId" = ? AND r."ownerId" = ?`, i.routineId, askerOf(ctx))[0];
    return r ? { threadId: String(r["threadId"]) } : {};
  },
  /** Is this routine its owner's own word (routine-handed.ts wordOf)? Told to that owner's turn only. */
  "agents.routine_word": (ctx: Ctx, i: { routineId: string }): { word?: "hand" | "asked"; event?: boolean } => {
    const r = routineBy(ctx.db, i.routineId);
    const word = r && r.ownerId === askerOf(ctx) ? wordOf(ctx.db, r) : undefined;
    return word ? { word, ...(r!.watchRef !== undefined ? { event: true } : {}) } : {};
  },
  /** Is this somebody else's own Assistant or outside agent? For what only its person may choose, asked by the chat and the engine (lib/others-own.ts). An agent that is not there is nobody's. */
  "agents.others_own": (ctx: Ctx, i: { agentId: string }): { othersOwn: boolean; owner?: string } => {
    const a = agentBy(ctx.db, i.agentId, true);
    const own = a !== null && isPrivateAgent(a);
    // whose it is, only for the server's own work (modules/chat/handlers/others-picks.ts)
    return { othersOwn: own && a.ownerId !== askerOf(ctx), ...(own && isHostService(ctx.principal) ? { owner: a.ownerId } : {}) };
  },
  /** which of these agents nobody can reach now: in the Trash, or erased. For who leads a project (modules/projects/handlers/project.ts) */
  "agents.gone": (ctx: Ctx, i: { ids: string[] }): { gone: string[] } => {
    const here = new Set(rows(ctx, `SELECT "id" FROM agents_agent WHERE "deletedAt" IS NULL AND "id" IN (SELECT value FROM json_each(?))`, JSON.stringify(i.ids)).map((r) => String(r["id"])));
    return { gone: i.ids.filter((id) => !here.has(id)) };
  },
  /** the agents a person could hand on, each with its folder and what says whose it is; the host leaves out the ones that are theirs alone (host/src/seams/people.ts) */
  "agents.folders_of": (ctx: Ctx, i: { person: string }): HandedAgent[] =>
    rows(
      ctx,
      `SELECT "id", "folderId", "name", "kind", "runtime", "projectId", "threadId", "paused" FROM agents_agent WHERE ${HANDED_ON}`,
      i.person,
    ).map((r) => ({ ...homeOf(r), name: String(r["name"]), paused: Number(r["paused"]) !== 0 })),
  /** the folder of every agent made for a project, whoever's it is: what lies in it follows the project when somebody is removed (host/src/seams/closed-projects.ts) */
  "agents.project_folders": (ctx: Ctx): Array<{ projectId: string; folderId: string }> =>
    rows(ctx, `SELECT "projectId", "folderId" FROM agents_agent WHERE "projectId" IS NOT NULL AND "folderId" IS NOT NULL`).map((r) => ({
      projectId: String(r["projectId"]),
      folderId: String(r["folderId"]),
    })),
  "agents.owned_by": (ctx: Ctx, i: { person: string }) => ({
    // the person's private assistant is theirs alone: it is not something to hand on, so the wizard does not list it (it goes with the person, below)
    agents: kept(rows(ctx, `SELECT "id", "name" FROM agents_agent WHERE ${HANDED_ON}`, i.person), "agent", "name"),
    routines: {
      ...kept(rows(ctx, `SELECT "id", "title" FROM agents_routine WHERE "ownerId" = ?`, i.person), "routine", "title"),
      // the agent each one runs on: the host decides by it who may be given the routine (host/src/seams/left-routines.ts)
      on: rows(
        ctx,
        `SELECT r."id" AS "routineId", a.* FROM agents_routine r LEFT JOIN agents_agent a ON a."id" = r."agentId" WHERE r."ownerId" = ?`,
        i.person,
      ).map((r) => ({ routineId: String(r["routineId"]), ownerId: String(r["ownerId"]), ...homeOf(r) })),
    },
  }),
  "agents.reassign_owned": async (
    ctx: Ctx,
    i: { person: string; kind: string; action: string; to?: string; keep?: string[] },
  ): Promise<number> => {
    const now = ctx.now();
    if (i.kind === "agents") {
      // `keep`: agents that are this person's alone. They stay as they are here and pause when their person is gone
      const keep = JSON.stringify(i.keep ?? []);
      const OTHERS = `${HANDED_ON} AND "id" NOT IN (SELECT value FROM json_each(?))`;
      if (i.action === "reassign" && i.to)
        return tryRun(
          ctx.db,
          `UPDATE agents_agent SET "ownerId" = ?, "updatedAt" = ? WHERE ${OTHERS}`,
          i.to,
          now,
          i.person,
          keep,
        );
      const mine = rows(ctx, `SELECT * FROM agents_agent WHERE ${OTHERS}`, i.person, keep);
      if (i.action === "pause") {
        const live = mine.filter((r) => Number(r["paused"]) === 0);
        for (const r of live) {
          tryRun(
            ctx.db,
            `UPDATE agents_agent SET "paused" = 1, "pausedReason" = ?, "pausedAt" = ?, "updatedAt" = ? WHERE "id" = ?`,
            OWNER_LEFT,
            now,
            now,
            String(r["id"]),
          );
          ctx.emit("agent.paused", String(r["id"]), { agentId: String(r["id"]), reason: OWNER_LEFT, by: i.person });
        }
        return live.length;
      }
      if (i.action === "delete") {
        // through the one path, so what the agents were doing stops with them
        for (const r of mine) await retire(ctx as unknown as AgentsCtx, agentOf(r), i.person);
        return mine.length;
      }
    }
    if (i.kind === "routines") {
      // `keep`: routines nobody else may be given. They stay as they are here and stop when their person is gone
      const keep = JSON.stringify(i.keep ?? []);
      const OTHERS = `"ownerId" = ? AND "id" NOT IN (SELECT value FROM json_each(?))`;
      if (i.action === "pause")
        return tryRun(
          ctx.db,
          `UPDATE agents_routine SET "enabled" = 0, "updatedAt" = ? WHERE ${OTHERS} AND "enabled" = 1`,
          now,
          i.person,
          keep,
        );
      if (i.action === "reassign" && i.to) {
        // like any routine handed on: the new owner has not read it, so it waits, off, for their own press
        const c = ctx as unknown as AgentsCtx;
        const moved = rows(ctx, `SELECT "id", "agentId" FROM agents_routine WHERE ${OTHERS}`, i.person, keep);
        for (const { id, agentId } of moved.map((r) => ({ id: String(r["id"]), agentId: String(r["agentId"]) }))) {
          tryRun(ctx.db, `UPDATE agents_routine SET "ownerId" = ?, "updatedAt" = ? WHERE "id" = ?`, i.to, now, id);
          passedOn(c.db, id);
          want(c, id, i.to, i.person);
          await setRunning(c, id, false);
          ctx.emit("agent.routine_delegated", agentId, { agentId, routineId: id, from: i.person, to: i.to, undo: false });
        }
        return moved.length;
      }
      if (i.action === "delete") return tryRun(ctx.db, `DELETE FROM agents_routine WHERE ${OTHERS}`, i.person, keep);
    }
    return 0;
  },
};
