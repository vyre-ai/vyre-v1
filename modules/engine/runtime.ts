// The engine runtime on a booted daemon (P-L2_23): built the first time a handler or the periodic job runs with the module's database, bound so the control handlers reach it, and told
// to recover the threads a dead host left mid-turn. Everything it needs from outside arrives through `EngineHostSeam` (host/src/seams/engine.ts): a way to call capabilities as a
// person, and the opener of real sessions. The turn engine itself stays in agent/src/turn-engine and knows nothing about modules.
import { withContextParts } from "./context-map.ts";
import { keepOn } from "./keep-on.ts";
import type { KeepOnDeps } from "./keep-on.ts";
import { waitChat } from "./handlers/wait-ended.ts";
import { helloOwed } from "./handlers/hello.ts";
import { HELLO } from "../../agent/src/turn-engine/hello.ts";
import fs from "node:fs";
import { sayLicense } from "./license-line.ts";
import { OWNER_LEFT } from "../../lib/agent-home.ts";
import { underOutsideAddress, withToolLimits } from "./tool-limits.ts";
import { sqlReplyOutbox } from "./reply-outbox.ts";
import { checkpointTurn, pointWanted } from "./checkpoints.ts";
import { turnMayStart } from "./rewind-gate.ts";
import path from "node:path";
import { bindRuntimeApi } from "./runtime-api.ts";
import { wireHooks } from "./hooks-wire.ts";
import { callHooksOf } from "./hooks-port.ts";
import { createTurnEngine } from "../../agent/src/turn-engine/engine.ts";
import type { TurnEngine } from "../../agent/src/turn-engine/engine.ts";
import type {
  SessionSpec,
  AccountQuery,
  EngineEvent,
  OpenSession,
  ResolvedAccount,
  TurnRow,
} from "../../agent/src/turn-engine/types.ts";
import { open } from "./handlers/control.ts";
import { PROVIDER_DEFAULT_WORDS } from "./handlers/extra/config.ts";
import { noteSpeed } from "./handlers/figures.ts";
import { noteUse } from "./handlers/work-clock.ts";
import { BRIDGE_PREFIX, bindBridge, createBridge } from "./handlers/bridge.ts";
import { shellReachesInternet } from "./shell-internet.ts";
import { screenAnswer, settleAnswer } from "./answer-audience.ts";
import { ANSWER_HELD } from "../../agent/src/turn-engine/engine.ts";
import { clearReads } from "../../host/src/seams/answer-reads.ts";
import { closedReads } from "../../lib/answer-closed.ts";
import type { Thing } from "../../lib/answer-closed.ts";
import { createCrewWatcher } from "./crew-watch.ts";
import { createNodeMirror } from "./node-mirror.ts";
import { firstTryOf } from "./first-try.ts";
import { dropStopCards, raiseBrakeAsk, unaskedStops } from "./handlers/brake-ask.ts";
import { raiseCheckpointAsk, rememberAsk } from "./handlers/checkpoint.ts";
import { dueAgain } from "./key-back.ts";
import { bindHeldNotes } from "./held-notes.ts";
import { noteNextAnswer, takeBackCards, takeBackQuestion } from "./stop-cards.ts";
import { bindScriptHost } from "./script-host.ts";
import { activeSubNodes } from "./sub-nodes.ts";
import { createSpendGate, holdOff } from "./spend-hold.ts";
import { bindSubagentGate } from "../../agent/src/tools/hooks.ts";
import { bindBeforeAct } from "../../agent/src/tools/home-gate.ts";
import { turnDidOf } from "../../agent/src/tools/turn-start.ts";
import { nameTag, nodeNoteBody } from "../../lib/helper-result.ts";
import { UNNAMED_AGENT, agentDisplay } from "./agent-names.ts";
import { createBackground, helpersWake } from "./background.ts";
import { backgroundLine } from "./own-subagents.ts";
import type { StreamEvent } from "./handlers/bridge.ts";
import type { Invoke } from "../../host/src/invoke.ts";
import { createEngineApiTools } from "./api-tools.ts";
import { recordToolUse, topTools } from "./tool-use.ts";
import { buildNodeOpener, buildOpener, roleBlocks } from "./session.ts";
import { remoteLauncher, routed, waitsForComputer } from "./node-turns.ts";
import { bindRelay } from "./relay.ts";
import { carryRoutineAnswer, carryRoutineRun, finishRoutineRun, noteUnmet, routineRunOf, settleRoutineRuns } from "./handlers/routine-run.ts";
import { withHeldNotes } from "./held-notes.ts";
import { DEVICE_WAIT_LINE, DEVICE_WAIT_STEP, SLEPT_WAIT_LINE } from "./device-turns.ts";
import type { NodeRelay } from "./node-turns.ts";
import { withRecall } from "./recall.ts";
import { teamKnows } from "./team-knows.ts";
import { checkDone } from "./done-check.ts";
import { withAudienceReset } from "./audience-reset.ts";
import { withChatSettings } from "./chat-settings.ts";
import { withSpaceKeyTurns } from "./space-key-turns.ts";
import { withSpaceRule } from "./space-rule.ts";
import { pauseStop, withStop } from "./ai-pause.ts";
import type { StopNow } from "./ai-pause.ts";
import { pausedState } from "./handlers/spend.ts";
import { swarmDeps } from "./swarm-deps.ts";
import { stepped as swarmStepped } from "./swarm-meter.ts";
import { ended as swarmEnded, recover as recoverSwarms } from "./swarm.ts";
import { withHidden } from "./hide-confidential.ts";
import { withAgentLimit } from "./agent-limit.ts";
import { readRule } from "./handlers/extra/config.ts";
import { createLimitSwitch } from "./switch-on-limit.ts";
import { createModelSwitch } from "./model-switch.ts";
import { afterChatTurn } from "./first-model.ts";
import { checkedOpen, createRunnableAccount } from "./runnable-account.ts";
import { skipLocked } from "./locked-account.ts";
import type { NodeCliProbe } from "./cli-programs.ts";
import { configureEngines, engines, enginesRoot } from "./engine-install.ts";
import { takingOver } from "./handover.ts";
import { capabilitySkills, createContextBuilder, runningLine, takeHandoff, withTurnContext } from "./context.ts";
import { withTranscript } from "./transcript.ts";
import { loadFolder, skillHome, withNativeSkills } from "./skills-native.ts";
import { withFolderBrings } from "./folder-load.ts";
import { getDigest, maybeRefreshDigest } from "./room-digest.ts";
import { withGoalFolder, type GoalFolderDeps } from "./goal-folder.ts";
import { withChatFolder } from "./chat-folder.ts";
import { createRoller } from "./rollover.ts";
import { forgetPlacement, placementOf } from "./placement-cache.ts";
import { folderOfChat } from "./folder-chat.ts";
import { noModelWords } from "./model-fallback.ts";
import { linkReply } from "./handlers/extra/reply-info.ts";
import { costOf, isPlan, resolveLocalBase, unlistedMicros } from "./turn-cost.ts";
import { scratchFolder, workFolder } from "./sandbox.ts";
import { createCompactor, withCompaction } from "./compact.ts";
import { talkReader, withFreshTalk } from "./fresh-talk.ts";
import type { Compactor } from "./compact.ts";
import {
  generationOf,
  keepEvery,
  keepsSession,
  logStore,
  onConversationErased,
  onMessageChanged,
  onThreadReload,
  resumeId,
  resumeIds,
  saveResumeId, chatToolDays, cutOldResults, noteSlimmed } from "./cli-sessions.ts";
import { slimRestingSessions } from "./chat-slim-files.ts";
import { recordAccountLimits } from "./handlers/usage.ts";
import { chaptersAfterTurn } from "./chapters-after.ts";
import { learnAfterTurn, titleAfterTurn } from "./learn.ts";
import { reviewAfter, reviewAnswered, reviewerOf } from "./handlers/reviewer.ts";
import { onTurnEnded, resumeTasks } from "./handlers/task-baton.ts";
import { ensureExtra } from "./handlers/extra/schema.ts";
import { createKeepAwake } from "./keep-awake.ts";
import { coalesceLive } from "./live-coalesce.ts";
import {
  cliSandboxCode,
  cliSandboxGap,
  defaultSandbox,
  egressPolicyOf,
  setGitLocal,
  wallEgress,
  windowsMode,
} from "./sandbox-default.ts";
import { GIT_LOCAL_HOST } from "./github-session.ts";
import { wslOn } from "../../sandbox/src/wsl/wsl.ts";
import { EGRESS_SETTING, recordEgress } from "./egress-log.ts";
import { settleLeft } from "../../sandbox/src/index.ts";
import type { AccessAsked, EgressRule } from "../../sandbox/src/index.ts";
import { asideLine } from "./aside-line.ts";
import { outsideAsk } from "./filled-by.ts";
import { closePluginRuntime, pluginRuntime } from "./plugin-host.ts";
import { bindOauthStore } from "./mcp-oauth.ts";
import { bindModelLister } from "./live-models.ts";
import { createPluginTools } from "./plugin-tools.ts";
import type { DefaultSandbox } from "./sandbox-default.ts";
import type { SandboxPlan } from "./sandbox.ts";
import type { AsideTold, EngineSessionPorts } from "./session.ts";
import type { PostAs } from "./handlers/bridge.ts";
import {
  bindEngine,
  bindOpener,
  bindStepOpen,
  keepForRestart,
  mintEngineId,
  setEngineStopping,
  sqlLeases,
  sqlMessages,
  sqlQueue,
  sqlWaits,
  sqlJournal,
  mintId,
} from "./projections.ts";
import type { Db, EngineCtx } from "./projections.ts";
import { goalWakeOf } from "./handlers/goal-line.ts";
import { lastRow } from "./word.ts";

export interface EngineHostSeam {
  /** 'host:<space>' for the lease. */
  holder: string;
  /** True when this host has the license rule (host/src/seams/engine.ts sets it). */
  licensed?: boolean;
  /** Call a capability. `as` is the person it runs for (the asker, the payer); omitted is the host's own service principal. */
  call(cap: string, input: unknown, as?: string, into?: string): Promise<unknown>;
  /** The sensitivity label access keeps for a chat (host/src/seams/chat-label.ts); undefined when none was set. */
  chatLabel?(threadId: string): string | undefined;
  /** The project a task or a folder is in (daemon/project-above.ts), nearest first; undefined when there is none or it could not be read. */
  projectOver?(of: { taskId?: string; folderId?: string }): string | undefined;
  /** the names of the keys an agent was given and may use for this person (host/src/daemon/agent-keys.ts) */
  keysOf?(agentId: string, asker: string): readonly string[];
  /** The Space goes out through its own internet address (731). */
  outsideAddress?(): boolean;
  /** Somebody in this chat who may use this agent that sits in it (host/src/seams/agent-beside.ts); undefined when there is nobody left. */
  agentPersonIn?(threadId: string, agentId: string): string | undefined;
  /** The real session opener. A daemon passes the host's `session` ports instead and the module builds it; a test passes a scripted one here. */
  openSession?: OpenSession;
  /** Told the API tool set when it is built (a measurement hands a real driver the engine's own tool context). */
  onApiTools?: (t: ReturnType<typeof createEngineApiTools>) => void;
  /** The host's ports for the real opener (Vault lookup, loopback MCP, scrub-miss report). With these and no `openSession`, the module builds the opener itself. */
  session?: EngineSessionPorts;
  /** Where CLI engines run sandboxed (work folders, the wall). Absent: CLI turns fail closed. */
  sandbox?: SandboxPlan;
  /** The host's invoke pipeline, for tools on API-key chats: each tool call is one capability invoke as the agent acting for the asker. Absent: an API chat answers in words only. */
  invoke?: Invoke;
  space?: string;
  /** The computers that joined the Space, for a turn pinned to one of them (node-turns.ts). Absent: no turn runs on a server. */
  nodes?: NodeRelay;
  /** The Space's git address for a CLI engine's process (github-session.ts): it pushes and fetches through the Space and never holds a GitHub token. */
  gitProxy?: import("./github-session.ts").GitProxyPort;
  /** True when the person is on their own computer (a local model on this machine is then reachable). */
  own?: (person: string) => boolean;
  /** A Space server only: does it hold this person's key now (locked-account.ts). Absent on a person's own computer. */
  keyHeld?: (person: string) => boolean;
  keyOpen?: (person: string) => boolean;
  /** Is this module db handle this daemon's own? Two daemons in one process (the two-computer tests) share the engine module, and only the daemon whose host half it holds builds its runtime. */
  ours?: (db: unknown) => boolean;
  /** Bytes into a Files upload slot, in process (the daemon's putToSlot): a goal's files over the inline limit go up this way. */
  putToSlot?: (url: string, bytes: Uint8Array) => Promise<void>;
  /** CLI engines: swap a program for a command (a fake CLI in a test), and extra read-only folders the sandbox must expose for it. Default: the real CLI, nothing extra. */
  cli?: {
    command?: Readonly<Record<string, readonly string[]>>;
    programRead?: readonly string[];
    /** Where programs are looked for (a test's own folders); default: this computer's PATH. */ probe?: NodeCliProbe;
    /** A test's stand-in for the providers the API drivers call. */ apiFetch?: typeof fetch;
  };
  /** The Space data directory. With it and no `sandbox`, the module builds the default sandbox for this platform on the first CLI turn (sandbox-default.ts). */
  dataDir?: string;
  /** Vyre installs a missing CLI engine into its own engines folder (engine-install.ts). The daemon's entry turns it on; a test daemon leaves it off and never downloads anything. */
  engines?: { install?: boolean };
  now?: () => number;
  /** The fetch for remote MCP servers: the network guard's (lib/net-guard.ts), so a private address is refused. Absent: a remote server answers "unavailable". */
  mcpFetch?: unknown;
  /** Replaces how a plugin's process is started (a test launcher). Default: the sandbox. */
  pluginLaunch?: unknown;
  /** Where the bridge logs a turn that failed or a reply it could not post. */
  log?: (msg: string, attrs?: Record<string, unknown>) => void;
  /** Run chat.post as an agent (the host builds the call with the agent as principal). With it the chat bridge is attached: the engine's replies become chat posts. */
  postAs?: PostAs;
  /** chat.helper.start with the agent as the principal, for the person who pressed a swarm's Start (host/src/seams/engine.ts). */
  helperAs?(agentId: string, actingFor: string, input: { threadId: string; title: string; instruction: string; idempotencyKey: string }): Promise<unknown>;
  /** May every one of these people do this on this resource, each on their own grants (the answer check, modules/engine/answer-audience.ts)? Absent: answers are posted unchecked, as before. */
  mayAll?(
    people: readonly string[],
    action: { perm: string | null; level: "view" | "use" | "edit" | "manage" },
    resource: { type: string; id: string | null },
  ): boolean;
  /** May every one of these people read this chat or channel, by the chat's own rule? Absent: nobody is known to. */
  readsChat?(people: readonly string[], chat: { type: string; id: string | null }): boolean;
  /** Does nobody of these people open this record with a field missing that one of `askers` sees (lib/answer-closed.ts)? Absent: no record counts as whole. */
  nothingMissing?(people: readonly string[], record: { type: string; id: string | null }, askers: readonly string[]): boolean;
  /** Every active person of the company, for the same check. Absent: a chat the whole company reads counts as closed. */
  everyone?(): readonly string[];
  /** The skills the turn context indexes and loads a focus skill from. Default: the skills module's loader (skills.list and skills.load as the asker), with the built-ins on disk when it cannot answer. */
  skills?: import("./context.ts").SkillsPort;
  /** Live turn events (text as it is written, the end, the message it became) for the host to put on the live socket. */
  stream?: (e: StreamEvent) => void;
  /** Runs once the runtime exists and before it is bound (the chat bridge attaches here). */
  extend?: (engine: TurnEngine) => void;
  /** Told at shutdown with the promise of the engine's close (CLI sessions ended, the sign-ins they refreshed saved), so the daemon waits for it before its databases close. */
  closing?: (done: Promise<void>) => void;
  /** Set by the module when a later host half has replaced this one while its opener was still open: closes that opener. The seam wiring calls it when this daemon stops. */
  retire?: () => Promise<void>;
  /** Told how many turns run here now, each time it changes (the desktop shell waits for 0 before it updates the app). */
  turns?: (running: number) => void;
}

interface AccountRow {
  ref: string;
  driver: string;
  kind: "api_key" | "subscription";
  providerId?: string;
  mine?: boolean;
  base?: string;
  keyless?: boolean;
  spaceKey?: boolean;
}
interface ResolveOut {
  why?: string;
  model?: string;
  servedModels?: string[];
  accountRef: string | null;
  payer: string | null;
  reason: ResolvedAccount["reason"];
  allowed: boolean;
  itemId?: string;
  fellBack?: boolean;
  needsYes?: boolean;
  via?: ResolvedAccount["via"];
  cappedFrom?: string;
  modelFallback?: { from: string; to?: string; why?: "full" };
  useModel?: string;
}

/** The provider a driver belongs to, for the session spec; the CLI engines run their vendor's models. */
const PROVIDER_OF_DRIVER: Readonly<Record<string, string>> = Object.freeze({
  claude_code: "anthropic",
  codex: "openai",
  grok: "xai",
});
export const providerOfDriver = (driver: string): string => PROVIDER_OF_DRIVER[driver] ?? driver;

const awake = createKeepAwake();
let host: EngineHostSeam | null = null;
let building: Promise<TurnEngine | null> | null = null;
let closeOpener: (() => Promise<void>) | null = null;
let detachBridge: (() => void) | null = null;
/** ends a held command-line turn as a pause (set once the engine is built; see createSpendGate) */
let endCliTurn: ((threadId: string, agentId: string, reason: string) => void) | null = null;
let closeUnlockWatch: (() => void) | null = null;

const clockOf = (h: EngineHostSeam): (() => number) => h.now ?? Date.now;

/** Ends the engine processes a host half's opener holds. One that will not close cleanly is said in that server's log, and does not hold its stop. */
const closeSaid = (of: EngineHostSeam | null, close: (() => Promise<void>) | null): Promise<void> =>
  close
    ? close().catch((e: unknown) =>
        of?.log?.("the engine processes of a server that stopped did not close cleanly", {
          error: e instanceof Error ? e.message : String(e),
        }),
      )
    : Promise.resolve();

/** The module's seam: the daemon calls this at boot with the host half (null at shutdown). */
export function setEngineHost(h: EngineHostSeam | null): void {
  // Bound as the host half arrives, not when the engine is first used: a script sent right after a start was refused ("Scripts cannot run here").
  if (h) bindScriptHost({ dataDir: () => h.sandbox?.dataDir ?? h.dataDir, plan: sandboxPlan }, clockOf(h));
  if (h === null) {
    void closePluginRuntime();
    awake.stop();
    closeUnlockWatch?.();
    closeUnlockWatch = null;
  } // plugin servers end with the daemon, and so does holding the computer awake
  // At shutdown the engine processes end and MCP tokens are revoked, and then the default sandbox's wall (its egress proxy) stops: the proxy outlives nothing it served, and nothing keeps the daemon's process alive.
  if (h === null) {
    // the bridge's looks-again timers stop here, before the databases close
    detachBridge?.();
    detachBridge = null;
    endCliTurn = null;
    // a daemon that got its seam back after a later one stopped still has what it built before that (its retire): nobody else calls it now, and its database closes next
    const left = host?.retire;
    if (host) delete host.retire;
    const done = Promise.all([closeSaid(host, closeOpener), left?.()])
      .then(() => closeDefaultSandbox())
      .catch(() => undefined);
    host?.closing?.(done);
  }
  // Two daemons in one process: the next host half replaces the first while the first daemon may still be running (its turns go on through the opener it built), so its opener is NOT closed here.
  // It is handed to the first host half as `retire`, which the seam wiring calls when that daemon stops without holding the seam any more; before, the opener was dropped here and never closed.
  // Its watch on the keys goes the same way: it runs as long as that daemon does, and ends with it, before its database closes.
  else if (host && h !== host && (closeOpener || closeUnlockWatch)) {
    const old = host,
      close = closeOpener,
      endWatch = closeUnlockWatch,
      // replaced a second time: what it left the first time is still open
      earlier = old.retire;
    closeUnlockWatch = null;
    old.retire = () => {
      endWatch?.();
      const done = Promise.all([closeSaid(old, close), earlier?.()]).then(() => undefined);
      old.closing?.(done);
      return done;
    };
  }
  closeOpener = null;
  // A server that starts after another one stopped does not ask the stopped one where a job belongs. While one is stopping the question stays, so an act still under way is held, never let through.
  if (h !== null && host === null) bindBeforeAct(null);
  if (h === null) {
    if (host !== null) setEngineStopping(true, host.ours);
  } else {
    setEngineStopping(false);
    // Where a job belongs is still asked while the server stops: its turns run on for some seconds, and with nobody to ask every act is let go. So it is the next start that forgets the closed engine.
    if (host === null) bindBeforeAct(null);
  }
  host = h;
  building = null;
  bindRelay(h?.nodes ?? null);
  const root = h?.engines?.install ? enginesRoot({ dataDir: h.dataDir }) : null;
  const vm = root !== null && wslEngines(h);
  configureEngines(
    root !== null
      ? {
          root: vm ? path.join(root, "wsl") : root,
          ...(vm
            ? { platform: process.arch === "arm64" ? ("linux-arm64-musl" as const) : ("linux-x64-musl" as const) }
            : {}),
          ...(h?.log ? { log: h.log } : {}),
        }
      : null,
  );
  if (h === null) {
    bindEngine(null);
    bindBridge(null);
    bindOpener(null);
    completer = null;
    compactor = null;
    bindStepOpen(null);
    bindModelLister(null);
  }
}

let dropWarm: ((threadId: string) => Promise<number>) | null = null;
/** End the warm engine sessions of a chat, so its next turn opens a new one (Rewind: the engine must not carry what was undone in its own memory). */
export async function dropWarmSessions(threadId: string): Promise<number> {
  return dropWarm ? dropWarm(threadId).catch(() => 0) : 0;
}

export function engineHost(): EngineHostSeam | null {
  return host;
}

/** Windows with WSL on and no plan of the host's: CLI engines run in Vyre's WSL sandbox, so the engines Vyre installs and looks for are the Linux builds in <engines>\wsl. */
function wslEngines(h: EngineHostSeam | null): boolean {
  return (
    h !== null &&
    process.platform === "win32" &&
    h.sandbox === undefined &&
    h.cli?.probe === undefined &&
    windowsMode() === "contained" &&
    wslOn()
  );
}
/** How CLI programs are looked for: the host's probe, or on Windows with the WSL sandbox only Vyre's Linux builds (a Windows claude.exe cannot run in the VM). */
function cliProbeOf(h: EngineHostSeam): NodeCliProbe | undefined {
  return h.cli?.probe ?? (wslEngines(h) ? { platform: "linux", env: { PATH: "" } } : undefined);
}

/** The sandbox plan plugin code runs in: the host's own, or the default for this platform. Rejects where nothing can confine it, and then nothing starts. */
export function sandboxPlan(): Promise<SandboxPlan> {
  const h = host;
  if (h?.sandbox) return Promise.resolve(h.sandbox);
  if (h?.dataDir) return defaultPlan(h.dataDir, cliRead(h))();
  return Promise.reject(new Error("no sandbox is set up on this computer"));
}

/** The resolver's refusal says which rule stops it, in a sentence of its own about this Space; anything else reads as the usual words. */
const ownWords = (m: unknown): string =>
  typeof m === "string" && m.startsWith("This Space") ? m : PROVIDER_DEFAULT_WORDS;

export async function resolveOne(
  h: Pick<EngineHostSeam, "call" | "log">,
  q: AccountQuery,
): Promise<ResolvedAccount | null> {
  // a refusal by the Space's AI policy (a provider-default turn where the policy limits models or the provider) reaches the turn as an engine.* code, so the chat shows the policy's words
  // with a model to pick, not "Your AI account could not be reached"; the host's error carries its code under .error
  const res = (await h
    .call(
      "engine.account.resolve",
      {
        threadId: q.threadId,
        agentId: q.agentId,
        askerId: q.askerId,
        ...(q.stepKey ? { stepKey: q.stepKey } : {}),
        ...(q.unavailable?.length ? { unavailable: [...q.unavailable] } : {}),
        ...(q.kind ? { kind: q.kind } : {}),
        ...(q.mayAsk ? { mayAsk: true } : {}),
      },
      q.askerId,
    )
    .catch((e: unknown) => {
      const err = (e as { error?: { code?: unknown; details?: { reason?: unknown } } } | null)?.error;
      if (err?.code === "permission.provider_label" && err.details?.reason === "policy_model")
        throw Object.assign(new Error(ownWords((err as { message?: unknown }).message)), {
          code: "engine.policy_model",
        });
      throw e;
    })) as ResolveOut;
  if (res.why === "no_model")
    throw Object.assign(new Error(noModelWords(res.model ?? null, res.servedModels ?? [])), {
      code: "engine.model_unavailable",
    });
  if (!res.allowed || !res.accountRef || !res.payer) {
    if (q.probe !== true)
      h.log?.("no account can pay for this turn", {
        threadId: q.threadId,
        agentId: q.agentId,
        asker: q.askerId,
        allowed: res.allowed,
        reason: res.reason,
        accountRef: res.accountRef ?? null,
      });
    return null;
  }
  const list = (await h.call("engine.accounts.list", {}, res.payer)) as { accounts: AccountRow[] };
  const row = list.accounts.find((a) => a.ref === res.accountRef);
  if (!row) {
    h.log?.("the account the turn resolved is not in the payer's list", {
      threadId: q.threadId,
      accountRef: res.accountRef,
      payer: res.payer,
    });
    return null;
  } // the key vanished between the two calls: treat as none, the next turn asks again
  return {
    ref: row.ref,
    ...(((row as { name?: string; title?: string }).name ?? (row as { title?: string }).title)
      ? { name: (row as { name?: string }).name ?? (row as { title?: string }).title }
      : {}),
    driver: row.driver,
    provider: providerOfDriver(row.driver),
    kind: row.kind,
    ...(row.providerId ? { providerId: row.providerId } : {}),
    payer: res.payer,
    reason: res.reason,
    ...(row.mine ? {} : { shared: true }),
    ...(res.itemId ? { itemId: res.itemId } : {}),
    ...(res.fellBack ? { fellBack: true } : {}),
    ...(res.needsYes ? { needsYes: true } : {}),
    ...(res.via ? { via: res.via } : {}),
    ...(res.cappedFrom ? { cappedFrom: res.cappedFrom } : {}),
    ...(row.base ? { base: row.base } : {}),
    ...(row.keyless ? { keyless: true } : {}),
    ...(row.spaceKey ? { spaceKey: true } : {}),
    ...(res.modelFallback ? { modelFallback: res.modelFallback } : {}),
    ...(res.model ? { model: res.model } : {}),
    ...(res.useModel ? { useModel: res.useModel } : {}),
  };
}

/** An account whose engine can run on this computer: the pick, or another account of the person when the pick's program is not installed (runnable-account.ts). */
function runnableAccount(
  h: EngineHostSeam,
  db: Db,
  placement: (threadId: string, agentId: string, asker: string) => Promise<string | undefined>,
): (q: AccountQuery) => Promise<ResolvedAccount | null> {
  // On a Space server a person's own account pays only while the server holds their key (locked-account.ts); the next account answers otherwise, said in the chat.
  const resolve = skipLocked({
    resolve: (q) => resolveOne(h, q),
    ...(h.keyHeld ? { held: h.keyHeld } : {}),
    asked: (q, ref) =>
      db.all(
        "SELECT 1 AS x FROM engine_unblock WHERE thread_id = ? AND agent_id = ? AND paid_ref = ?",
        q.threadId,
        q.agentId,
        ref,
      ).length > 0,
    onDevice: async (q) => (await placement(q.threadId, q.agentId, q.askerId)) === "device",
    ...(h.postAs ? { postAs: h.postAs } : {}),
    ...(h.log ? { log: h.log } : {}),
  });
  // A host that hands in its own opener (a test's scripted one) starts no program of ours: nothing to check, and one resolve per turn.
  if (h.openSession) return resolve;
  return createRunnableAccount({
    call: h.call,
    resolve,
    ...(h.cli?.command ? { command: h.cli.command } : {}),
    ...(cliProbeOf(h) ? { probe: cliProbeOf(h) as NodeCliProbe } : {}),
    ...(h.postAs ? { postAs: h.postAs } : {}),
    ...(h.log ? { log: h.log } : {}),
    ...(engines() ? { engines: engines()! } : {}),
    // the host's own sandbox plan decides where it gives one; otherwise this computer's (sandbox-default.ts)
    ...(h.sandbox ? {} : { unsandboxed: () => cliSandboxGap() }),
  });
}

/** The task an unattended turn with no AI account leaves for the person. A chat turn leaves none: the chat shows it inline (apps/app/src/places/chats/conversation/status.ts). The app opens the direct sign-in for it (apps/app/src/places/chats/needsyou/account.ts holds the same title; test/no-account-title.test.ts keeps them equal). */
export const NO_ACCOUNT_TITLE = "Connect an AI account";
/** Titles earlier builds gave the same task; the sweep closes those too. */
const NO_ACCOUNT_TITLES: ReadonlySet<string> = new Set([NO_ACCOUNT_TITLE, "Add a key so your agent can answer"]);

type NoAccountInfo = { threadId: string; turnId: string; agentId: string; asker: string; routine: boolean };

async function unblock(h: EngineHostSeam, db: Db, info: NoAccountInfo): Promise<void> {
  if (!info.routine) return; // a person is in the chat: the failed turn says so there, and no task piles up per message
  const key = `no-account:${info.asker}`; // one per person, whatever the thread or the run
  const made = (await h.call(
    "tasks.create",
    {
      kind: "unblock",
      title: NO_ACCOUNT_TITLE,
      summary: "So your agent can answer.",
      assigned: { kind: "person", id: info.asker },
      notes: { "person.only": "1" },
      source: { kind: "chat", id: info.threadId },
      idempotencyKey: key,
    },
    info.asker,
  )) as { task?: { id?: string } };
  const taskId = made.task?.id;
  if (taskId)
    db.run(
      "INSERT OR REPLACE INTO engine_unblock (task_id, thread_id, agent_id, asker, at, row_qseq) VALUES (?, ?, ?, ?, ?, ?)",
      taskId,
      info.threadId,
      info.agentId,
      info.asker,
      (h.now ?? Date.now)(),
      lastRow(db, info.threadId, info.agentId) ?? null,
    );
}

/**
 * Closes every open no-account Unblock whose person now has a usable AI account (a connected, working one). Runs when a provider is added and at boot, so the tasks older builds piled up
 * go away by themselves. The task is canceled as the person it is assigned to (they are who it was for); the wake row goes with it. Returns the ids it closed.
 */
export async function closeNoAccountTasks(db: Db): Promise<string[]> {
  const h = host;
  if (!h) return [];
  type Open = { id: string; title: string; assigned?: { kind?: string; id?: string } };
  const open: Open[] = [];
  let cursor: string | undefined;
  do {
    const ask = { scope: "all", kinds: ["unblock"], states: ["todo", "doing"], limit: 200, ...(cursor ? { cursor } : {}) };
    const page = (await h.call("tasks.list", ask)) as { tasks?: Open[]; next?: string };
    open.push(...(page.tasks ?? []));
    cursor = page.next;
  } while (cursor);
  const mine = open.filter(
    (t) => NO_ACCOUNT_TITLES.has(t.title) && t.assigned?.kind === "person" && typeof t.assigned.id === "string",
  );
  const usable = new Map<string, boolean>();
  const closed: string[] = [];
  for (const t of mine) {
    const person = t.assigned!.id as string;
    if (!usable.has(person)) {
      try {
        usable.set(
          person,
          (
            (await h.call("engine.accounts.list", {}, person)) as { accounts?: Array<{ status?: string }> }
          ).accounts?.some((a) => a.status === "ok") === true,
        );
      } catch {
        usable.set(person, false);
      }
    }
    if (!usable.get(person)) continue;
    try {
      await h.call("tasks.transition", { taskId: t.id, to: "canceled", note: "An AI account is connected." }, person);
      db.run("DELETE FROM engine_unblock WHERE task_id = ?", t.id);
      closed.push(t.id);
    } catch (e) {
      h.log?.("could not close a no-account task", { taskId: t.id, error: e instanceof Error ? e.message : String(e) });
    }
  }
  return closed;
}

/** The Need behind a paid fallback: one per chat, agent and key. Marking it Done is the yes: the row it leaves lets the key answer here, and the agent carries on (wakeAfterUnblock). */
async function askToPay(h: EngineHostSeam, db: Db, q: AccountQuery, to: ResolvedAccount): Promise<void> {
  const list = (await h.call("engine.accounts.list", {}, to.payer)) as {
    accounts: Array<{ ref: string; name?: string; title?: string }>;
  };
  const row = list.accounts.find((a) => a.ref === to.ref);
  const name = row?.name ?? row?.title ?? to.ref;
  const made = (await h.call(
    "tasks.create",
    {
      kind: "unblock",
      title: `Use ${name}?`,
      summary: to.needsYes
        ? `${name} is your paid key, and you have not chosen it for this. It bills for what it uses. Mark this done to let it answer, for this chat.`
        : h.keyHeld && !h.keyHeld(to.payer)
          ? `Your sign-ins are closed on this server. ${name} could answer, and it bills for what it uses. Mark this done to let it, for this chat, or sign in again and your own account answers.`
          : `The account this chat runs on is out for now. ${name} could answer, and it bills for what it uses. Mark this done to let it, for this chat.`,
      assigned: { kind: "person", id: to.payer },
      notes: { "person.only": "1" },
      source: { kind: "chat", id: q.threadId },
      idempotencyKey: `paid-fallback:${q.threadId}:${q.agentId}:${to.ref}`,
    },
    q.askerId,
  )) as { task?: { id?: string } };
  const taskId = made.task?.id;
  if (taskId)
    db.run(
      "INSERT OR REPLACE INTO engine_unblock (task_id, thread_id, agent_id, asker, at, paid_ref, row_qseq) VALUES (?, ?, ?, ?, ?, ?, ?)",
      taskId,
      q.threadId,
      q.agentId,
      to.payer,
      (h.now ?? Date.now)(),
      to.ref,
      lastRow(db, q.threadId, q.agentId) ?? null,
    );
}

/** The turn's usage against the spend limits, at what it really cost (turn-cost.ts): a sign-in is in its plan (0), an API key turn is the provider's price or the list price, an unknown price is 0. */
export function costMicrosOf(turn: Readonly<TurnRow>, account: ResolvedAccount | null, local = false): number {
  const i = turn.info;
  // a plan, a flat plan (OpenCode Go) or a keyless local server is not money, whatever the Details estimate for it
  if (isPlan(account ?? undefined) || local) return 0;
  const priced = costOf({
    model: turn.model ?? "",
    tokensIn: turn.tokensIn,
    tokensOut: turn.tokensOut,
    ...(account ? { driver: account.driver, provider: account.provider, accountKind: account.kind } : {}),
    ...(i?.cacheReadTokens !== undefined ? { cacheReadTokens: i.cacheReadTokens } : {}),
    ...(i?.cacheWriteTokens !== undefined ? { cacheWriteTokens: i.cacheWriteTokens } : {}),
    ...(i?.costUsd !== undefined ? { costUsd: i.costUsd } : {}),
    ...(turn.startedAt ? { at: turn.startedAt } : {}),
  }).micros;
  if (priced !== undefined) return priced;
  // no price and no reported cost: a plan, a flat plan or a local server costs nothing, but anything else (an unlisted model on a key, an account whose kind is not known) is the provider's dearest listed price on the usage
  return unlistedMicros(account?.provider, turn.tokensIn, turn.tokensOut);
}

/** What a turn whose model nothing named ran on: the engine's own default, said so, never "unknown". */
function defaultModelLabel(a: ResolvedAccount | null): string {
  const t: Record<string, string> = {
    claude_code: "Claude Code's default model",
    codex: "Codex's default model",
    grok: "Grok's default model",
  };
  return a ? (t[a.driver] ?? `${a.driver} default model`) : "unknown";
}

async function meter(h: EngineHostSeam, turn: Readonly<TurnRow>, account: ResolvedAccount | null): Promise<void> {
  if (turn.tokensIn + turn.tokensOut === 0) return;
  // a keyless server given by name: free only if it answers with private addresses
  const local =
    account?.keyless === true &&
    (await resolveLocalBase(account.base, {
      now: h.now?.(),
      ...(h.session?.resolveHost ? { resolve: (n: string) => h.session!.resolveHost!(n) } : {}),
    }));
  await h.call(
    "engine.turn.record_usage",
    {
      turnId: turn.id,
      tokensIn: turn.tokensIn,
      tokensOut: turn.tokensOut,
      costMicros: costMicrosOf(turn, account, local),
      model: turn.model ?? defaultModelLabel(account),
      ...(account?.itemId ? { itemId: account.itemId } : {}),
    },
    // the usage is the payer's (the account's owner, or whoever the Space's key is counted against), not the person the turn ran for (F75)
    turn.paidBy ?? turn.asker,
  );
}

export interface CompleteIn {
  /** The request runs on the person's own computer (their chats run there): the opener starts its engine process there. */ onDevice?: boolean;
  account: ResolvedAccount;
  /** The chats whose words are in the prompt (space-rule.ts). Left out: refused under a label rule. */
  chats?: readonly string[] | undefined;
  system?: string;
  prompt: string;
  model?: string;
  /** Work as this agent (a hook's check runs as the agent whose event it reads); absent: the memory upkeep pseudo-agent. */ agentId?: string;
}
export interface CompleteOut {
  text: string;
  tokensIn: number;
  tokensOut: number;
}
let completer: ((i: CompleteIn) => Promise<CompleteOut>) | null = null;
let compactor: Compactor | null = null;
/** engine.compact's worker (compact.ts): the chat's engine compacts itself, or Vyre compacts for it. Null before the runtime exists. */
export const compactorOf = (): Compactor | null => compactor;
/** One request and one answer on an account, through the same opener the turn engine uses: for jobs that need a model but are not a chat (memory upkeep). Null before the runtime exists. */
export const completerOf = (): typeof completer => completer;
/** Tests: stand in for the runtime's one-request completer. */
export const bindCompleter = (c: typeof completer): void => {
  completer = c;
};

/** One request for a background job (the room digest, picking who answers): the account is one the asker can run on, and the request runs as them (the key is opened from the Vault for them). */
export async function completeAsAsker(
  call: (cap: string, input: unknown, as?: string) => Promise<unknown>,
  i: { asker: string; accountRef: string; model?: string; system: string; prompt: string; chats: readonly string[]; agentId?: string },
): Promise<{ text: string }> {
  const run = completer;
  if (!run) throw new Error("The engine is not running on this host.");
  const { turnsRunHere } = await import("./handlers/place.ts");
  const list = (await call("engine.accounts.list", {}, i.asker)) as {
    accounts: Array<{
      ref: string;
      driver: string;
      kind: "api_key" | "subscription";
      base?: string;
      keyless?: boolean;
      itemId?: string;
    }>;
  };
  const row = list.accounts.find((a) => a.ref === i.accountRef);
  if (!row) throw new Error("That account is not one the asker can run on.");
  if (!(await turnsRunHere((cap, x) => call(cap, x, i.asker), i.asker, Date.now(), row.driver)))
    throw new Error("This person's chats run on their own computer, not here.");
  const account = {
    ref: row.ref,
    driver: row.driver,
    provider: providerOfDriver(row.driver),
    kind: row.kind,
    payer: i.asker,
    reason: "starter",
    ...(row.itemId ? { itemId: row.itemId } : {}),
    ...(row.base ? { base: row.base } : {}),
    ...(row.keyless ? { keyless: true } : {}),
  } as ResolvedAccount;
  const out = await run({
    account,
    prompt: i.prompt,
    chats: i.chats,
    system: i.system,
    ...(i.agentId ? { agentId: i.agentId } : {}),
    ...(i.model ? { model: i.model } : {}),
  });
  return { text: out.text };
}

/** Run one turn of a pseudo-agent on the account and collect its text and token counts. */
async function oneShot(openSession: OpenSession, i: CompleteIn, now: () => number): Promise<CompleteOut> {
  const n = now();
  const threadId = `oneshot_${n.toString(36)}`;
  const agent = {
    id: i.agentId ?? "memory-upkeep",
    name: i.agentId ? "Hook check" : "Memory upkeep",
    mode: "lead" as const,
    ...(i.system ? { role: i.system } : {}),
    ...(i.model ? { model: i.model } : {}),
    accountRef: i.account.ref,
  };
  // lean: the system prompt is the job's own, with no tools, MCP, settings, memory files or skills, so a learning pass on a CLI costs a few hundred tokens more than its prompt, not thousands
  const session = await openSession({
    threadId,
    agent,
    asker: i.account.payer,
    turnId: `trn_${n.toString(36)}`,
    traceId: "0".repeat(32),
    account: i.account,
    ...(i.chats ? { chats: i.chats } : {}),
    tools: "none",
    lean: true,
    ...(i.onDevice ? { onDevice: true } : {}),
  });
  let text = "";
  let tokensIn = 0;
  let tokensOut = 0;
  try {
    const trigger = {
      id: `msg_${n.toString(36)}`,
      threadId,
      threadSeq: 1,
      author: { kind: "person" as const, id: i.account.payer },
      mentions: [],
      depth: 0,
      body: i.prompt,
    };
    for await (const ev of session.send({
      threadId,
      turnId: `trn_${n.toString(36)}`,
      agent,
      trigger,
      history: [],
      listeners: [],
      asker: i.account.payer,
    })) {
      if (ev.type === "text") text += ev.text;
      else if (ev.type === "usage") {
        tokensIn += ev.inputTokens;
        tokensOut += ev.outputTokens;
      } else if (ev.type === "error") throw Object.assign(new Error(`${ev.code}: ${ev.message}`), { code: ev.code });
      else if (ev.type === "done") break;
    }
  } finally {
    await session.close().catch(() => undefined);
  }
  return { text, tokensIn, tokensOut };
}

/** The Space's internet setting as the wall's rule, read now (each engine process start): the setting's value through wallEgress, the one builder. */
export async function spaceRule(call: EngineHostSeam["call"]): Promise<EgressRule> {
  const out = (await call("settings.get", { key: EGRESS_SETTING })) as { row?: { value?: unknown } } | undefined;
  return wallEgress(egressPolicyOf(out?.row?.value)).rule;
}

/**
 * What a CLI engine may touch on files, asked as each engine process starts (owner ruling 3 Nov): on the person's own computer (their Personal Space, or a Space their computer hosts) the folders they
 * added to Vyre from it; anywhere else the Space's server rules (the work folder and the Space's toolbox). A Space that cannot be read is a server; folders that cannot be read are none.
 */
export async function engineAccessFor(call: EngineHostSeam["call"], asker: string): Promise<AccessAsked> {
  const out = (await call("spaces.get", {}, asker)) as
    | { space?: { kind?: string; owner?: string; address?: { mode?: string } } }
    | undefined;
  const s = out?.space;
  const own = s !== undefined && s.owner === asker && (s.kind === "personal" || s.address?.mode === "device");
  if (!own) return { where: "server", folders: [] };
  const mounts = (await call("mounts.engine_folders", { person: asker }).catch(() => ({ folders: [] }))) as {
    folders?: Array<{ path?: unknown }>;
  };
  return {
    where: "own",
    folders: (mounts.folders ?? []).map((f) => f.path).filter((p): p is string => typeof p === "string"),
  };
}

let defaultBuilt: DefaultSandbox | null = null;
/** What the sandbox lets a CLI engine read besides the system: the host's extra folders and Vyre's engines folder, where an engine Vyre installed lives (it may be installed after the sandbox is built). */
function cliRead(h: EngineHostSeam): readonly string[] | undefined {
  const root = engines()?.root;
  const extra = [...(h.cli?.programRead ?? []), ...(root ? [root] : [])];
  return extra.length > 0 ? extra : undefined;
}

let defaultBuilding: Promise<DefaultSandbox> | null = null;
/** What the Windows sandbox is doing while a turn waits for it, in the words of the turn's live line. */
let windowsPhase: "import" | "start" = "start";
/** The default sandbox plan for this platform, built once per runtime (again after the Windows sandbox's VM stopped). */
export const defaultPlan = (dataDir: string, programRead?: readonly string[]) => async (): Promise<SandboxPlan> => {
  const p = (defaultBuilding ??= defaultSandbox({
    dataDir,
    ...(programRead ? { programRead } : {}),
    onPhase: (ph) => {
      windowsPhase = ph;
    },
  }).then(
    (d) => {
      defaultBuilt = d;
      if (d.plan.sandbox.kind === "wsl")
        void d.plan.sandbox.agent.exited.then(() => {
          if (defaultBuilding === p) {
            defaultBuilding = null;
            defaultBuilt = null;
          }
        });
      return d;
    },
    (e: unknown) => {
      defaultBuilding = null;
      throw e;
    },
  ));
  return (await p).plan;
};
/** The Windows sandbox, when it is not up yet: what to wait for and the live line's words. Null when it is up (or this is not Windows). */
function warmWindowsSandbox(
  dataDir: string,
  programRead?: readonly string[],
): { ready: Promise<void>; words: () => string } | null {
  if (defaultBuilt !== null && defaultBuilding !== null) return null;
  return {
    ready: defaultPlan(dataDir, programRead)().then(() => undefined),
    words: () =>
      windowsPhase === "import"
        ? "Setting up the Windows sandbox, once: this takes a few minutes"
        : "Starting the Windows sandbox, first turn after a restart",
  };
}
/** Stop the default sandbox's wall (daemon shutdown, tests). */
export async function closeDefaultSandbox(): Promise<void> {
  const d = defaultBuilt;
  defaultBuilt = null;
  defaultBuilding = null;
  await d?.close();
}

/**
 * Build and bind the runtime, once, on this module's database; then recover threads a dead host left with work queued or running. Returns null when no host half is configured
 * (a daemon without the engine seam, or a unit test), in which case the control handlers keep raising internal.unavailable.
 */
export function ensureRuntime(ctx: Pick<EngineCtx, "db">): Promise<TurnEngine | null> {
  // Built and bound only on the database of the daemon this host half belongs to. Where two daemons share the process (the two-computer tests), the other's periodic job or consumer reached here too and
  // built the runtime on its own database with this host half; when that daemon stopped, its database closed under the runtime and every message after it failed ("database is not open").
  // The check comes first so that daemon binds nothing, the MCP sign-in store included.
  if (host?.ours && !host.ours(ctx.db)) return Promise.resolve(null);
  bindOauthStore(ctx as never); // the sealed MCP sign-in tokens are read through the module's own ctx (db, seal, clock)
  if (!host || (!host.openSession && !host.session)) return Promise.resolve(null); // no way to open a session: the control handlers keep answering internal.unavailable
  // One runtime per host: every call after the first answers with it. The opener below is part of it; building another on each call left the first one, the one with the live CLI sessions, unreachable
  // for closeOpener, so Quit closed an empty pool and the engine process, its MCP socket and its egress proxy outlived the daemon.
  if (building) return building;
  const h = host;
  const hooksPort = wireHooks(h);
  const apiTools =
    host.invoke && host.space
      ? createEngineApiTools({
          invoke: host.invoke,
          space: host.space,
          usage: {
            record: (agentId, tool) => recordToolUse(ctx.db, agentId, tool, (h.now ?? Date.now)()),
            top: (agentId) => topTools(ctx.db, agentId),
          },
          system: roleBlocks(h.call),
          call: h.call,
          hooks: callHooksOf(hooksPort, "api"),
          plugins: createPluginTools({ call: h.call, runtime: pluginRuntime, ...(h.log ? { log: h.log } : {}) }),
        })
      : undefined;
  if (apiTools) host.onApiTools?.(apiTools);
  const now0 = clockOf(h);
  // a CLI engine's own session id, kept per chat, agent and person so a restart or an eviction resumes it; and the chat's "Keep this every time" for the CLI's own compaction
  const sessions = {
    resume: (k: { threadId: string; agentId: string; person: string; driver: string; tools?: "none" }) =>
      keepsSession(k) ? resumeId(ctx.db, k) : null,
    checkpoint: (
      k: { threadId: string; agentId: string; person: string; driver: string; tools?: "none" },
      id: string | null,
    ) => {
      if (keepsSession(k)) saveResumeId(ctx.db, k, id, now0());
    },
    kept: {
      ids: (driver: string) => resumeIds(ctx.db, driver),
      now: now0,
      // resting chats are made small beside the start of the next one (chat-slim-files.ts); how long full tool results stay is the Space's setting
      slim: (home: string, log?: (line: string) => void): void => {
        void chatToolDays(h.call)
          .then(async (days) => {
            cutOldResults(ctx.db, now0(), days);
            noteSlimmed(ctx.db, home, await slimRestingSessions(home, now0(), days, log), now0());
          })
          .catch(() => log?.("old chats could not be made smaller"));
      },
    },
    keep: (threadId: string) => keepEvery(ctx.db, threadId),
    // an API key session's own log, so it goes on after a restart (agent/src/engine/store.ts)
    log: logStore(ctx.db, now0),
  };
  // the Space's internet setting, read as each engine process starts, and where the process went (the turn's details, and the audit log for a refusal)
  const egress = {
    rule: () => spaceRule(h.call),
    record: (where: { person: string; threadId: string }, e: Parameters<typeof recordEgress>[3]) =>
      recordEgress(ctx.db, h.call, where, e, now0, h.log),
  };
  const access = (asker: string) => engineAccessFor(h.call, asker);
  // what an engine left that this computer would run by itself: said in its chat, by the line made further down
  let tellAside: AsideTold | null = null;
  // the Space's git address, answered inside the egress proxy of a walled engine (sandbox-default.ts)
  setGitLocal(h.gitProxy ? { host: GIT_LOCAL_HOST, handle: (req, res) => h.gitProxy!.serve(req, res) } : null);
  // the agent woken when the last background helper of its chat has ended: the turn engine is built later, so the call goes through this
  let wakeAgent: ReturnType<typeof helpersWake> | null = null;
  const background = createBackground({
    db: ctx.db,
    now: now0,
    wake: (...a) => wakeAgent?.(...a),
    // a task line of the engine names the call that started a subagent and its task id: a hook inside that subagent says agent_id and means the task id (sub-nodes.ts)
    onTask: (threadId, t) => {
      if (t.state === "start" && t.taskId) activeSubNodes()?.bindTask(threadId, t.taskId, t.id);
    },
    ...(h.log ? { log: h.log } : {}),
  });
  bindSubagentGate(
    createSpendGate(
      () => activeSubNodes(),
      (threadId, agentId, reason) => void endCliTurn?.(threadId, agentId, reason),
    ),
  );
  // "Pause all AI", read from the saved row each time, so it holds from the moment it is pressed
  const stop: StopNow = () => pauseStop(pausedState(ctx));
  const opener = host.openSession
    ? null
    : buildOpener({
        stop,
        background,
        sessions,
        egress,
        access,
        aside: (of, asides) => tellAside?.(of, asides),
        ...(h.gitProxy ? { gitProxy: h.gitProxy } : {}),
        ...(h.own ? { own: h.own } : {}),
        ...(apiTools ? { apiTools } : {}),
        session: host.session as EngineSessionPorts,
        call: h.call,
        ...(h.log ? { log: h.log } : {}),
        ...(host.sandbox ? { sandbox: host.sandbox } : {}),
        ...(host.cli?.command ? { cliCommand: host.cli.command } : {}),
        ...(cliProbeOf(host) ? { cliProbe: cliProbeOf(host) as NodeCliProbe } : {}),
        ...(host.cli?.apiFetch ? { apiFetch: host.cli.apiFetch } : {}),
        ...(host.dataDir ? { dataDir: host.dataDir, defaultSandbox: defaultPlan(host.dataDir, cliRead(host)) } : {}),
      });
  // the composer's model menu asks each subscription engine for its own list, through this opener: the person's sandbox and sign-in, as a turn would run (live-models.ts)
  bindModelLister(opener ? (account, asker, o) => opener.models(account, asker, o) : null);
  // a turn whose engine Vyre is installing says so on its live line ("Setting up Codex"); the line is the bridge's, which exists once the runtime is built below
  let setupLine: ((e: StreamEvent) => void) | null = null;
  const installer = engines();
  const dataDir0 = host.dataDir;
  const read0 = cliRead(host);
  const baseOpen =
    host.openSession ??
    checkedOpen((opener as NonNullable<typeof opener>).openSession, {
      ...(host.cli?.command ? { command: host.cli.command } : {}),
      ...(cliProbeOf(host) ? { probe: cliProbeOf(host) as NodeCliProbe } : {}),
      ...(installer ? { engines: installer } : {}),
      ...(host.sandbox ? {} : { unsandboxed: () => cliSandboxGap(), unsandboxedCode: () => cliSandboxCode() }),
      // the Windows sandbox's first start after a restart (or its one-time set-up) is a live line, not a silent wait
      ...(process.platform === "win32" && windowsMode() === "contained" && !host.sandbox && dataDir0
        ? { warm: () => warmWindowsSandbox(dataDir0, read0) }
        : {}),
      live: (e) => setupLine?.(e),
    });
  // a turn the person pinned to one of their servers opens through that server's opener; everything else opens as before
  const nodeOpeners = new Map<string, ReturnType<typeof buildNodeOpener>>();
  // a test's stand-in network for the API drivers (engineCli.apiFetch) reaches a turn on one of the person's servers too, as it does a turn on the Space; absent, the real network
  const openerHost = {
    stop,
    ...(h.own ? { own: h.own } : {}),
    ...(apiTools ? { apiTools } : {}),
    ...(host.cli?.apiFetch ? { apiFetch: host.cli.apiFetch } : {}),
    session: host.session as EngineSessionPorts,
    call: h.call,
    egress: { rule: egress.rule },
    access,
  };
  // a person's own computer (node device:<id>): their turns only, and the engine there works in the folders they added to Vyre from that computer (mounts.engine_folders, lane l-openweb's list)
  const deviceFolders = (person: string, deviceId: string) => async (): Promise<string[]> => {
    const out = (await h.call("mounts.engine_folders", { person }).catch(() => ({ folders: [] }))) as {
      folders?: Array<{ path?: unknown; deviceId?: unknown }>;
    };
    return (out.folders ?? [])
      .filter((f) => f.deviceId === deviceId && typeof f.path === "string")
      .map((f) => f.path as string);
  };
  const nodeOpener = (nodeId: string, person?: string) => {
    const key = person === undefined ? nodeId : `${nodeId}\u0000${person}`;
    let o = nodeOpeners.get(key);
    if (!o) {
      const device = nodeId.startsWith("device:") && person !== undefined ? nodeId.slice(7) : null;
      o = buildNodeOpener(
        device ? { ...openerHost, folders: deviceFolders(person!, device) } : openerHost,
        remoteLauncher(h.nodes as NodeRelay, nodeId, person),
      );
      nodeOpeners.set(key, o);
    }
    return o.openSession;
  };
  // the Space's own server, as a line says it ("continuing on the Northwind server"); a Personal Space is the person's computer
  let spaceLine: Promise<string> | null = null;
  const spaceName = (): Promise<string> =>
    (spaceLine ??= (h.call("spaces.get", {}) as Promise<{ space?: { name?: string; kind?: string } }>)
      .then((r) =>
        r.space?.kind === "personal"
          ? "this computer"
          : r.space?.name
            ? `the ${r.space.name} server`
            : "the Space's server",
      )
      .catch(() => {
        spaceLine = null;
        return "the Space's server";
      }));
  const serverName = async (serverId: string, person: string): Promise<string | undefined> =>
    (
      ((await h.call("network.my_computers", {}, person)) as { computers?: Array<{ serverId: string; name: string }> })
        .computers ?? []
    ).find((x) => x.serverId === serverId)?.name;
  // a line in the chat from the agent whose turn it is, as the bridge posts its own (a turn_status block)
  const noteLine = (agentId: string, actingFor: string, threadId: string, data: Record<string, unknown>): void => {
    if (!h.postAs) return;
    void Promise.resolve(
      h.postAs(agentId, {
        actingFor,
        threadId,
        body: "",
        mentions: [],
        clientId: BRIDGE_PREFIX + mintEngineId("b", now0()).slice(2),
        blocks: [{ type: "turn_status", v: 1, data }],
      }),
    ).catch((e: unknown) =>
      h.log?.("a line about where a chat runs was not posted", {
        threadId,
        error: e instanceof Error ? e.message : String(e),
      }),
    );
  };
  tellAside = (of, asides) => {
    h.log?.("put aside what an engine left that this computer would run by itself", { threadId: of?.threadId ?? null, asides });
    if (of?.agent) noteLine(of.agent, of.person, of.threadId, { state: "note", text: asideLine(asides) });
  };
  // what the team knows, read as the agent in its chat so it gets no more than everyone in that chat may read; without the door there is no lookup
  const teamLookup = teamKnows(async (cap, input, who) => {
    if (!h.invoke || !h.space) return {};
    const r = await h.invoke(cap, input, {
      space: h.space,
      principal: { kind: "agent", id: who.agentId },
      actingFor: who.asker,
      origin: "engine",
      thread: who.threadId,
    });
    return r.status === "ok" ? r.output : {};
  }, async (agentId, asker) => ((await h.call("agents.get", { agentId }, asker)) as { agent: { toolsAllowed?: string[]; toolsDenied?: string[] } }).agent);
  // what a synced folder (a goal's, or the chat's own) needs: read as the asker (the read gate holds), written as the agent acting for the asker
  const folderDir = host.sandbox?.dataDir ?? host.dataDir;
  const folderDeps: GoalFolderDeps | null = folderDir
    ? {
        workOf: (spec) => workFolder(folderDir, spec.asker, spec.threadId, spec.agent.id),
        terminal: (spec) =>
          !!host.openSession || spec.account?.driver === "claude_code" || spec.account?.driver === "codex",
        read: (cap, input, asker) => h.call(cap, input, asker),
        ...(h.putToSlot ? { put: h.putToSlot } : {}),
        say: (t, data) => noteLine(t.agentId, t.asker, t.threadId, data),
        act: async (cap, input, who) => {
          if (!h.invoke || !h.space) return h.call(cap, input, who.asker);
          const r = await h.invoke(cap, input, {
            space: h.space,
            principal: { kind: "agent", id: who.agentId },
            actingFor: who.asker,
            origin: "engine",
            ...(who.threadId ? { folderChat: who.threadId } : {}),
          });
          if (r.status !== "ok")
            throw Object.assign(new Error(`${cap} was held for approval`), {
              code: "permission.on_hold",
              taskId: r.taskId,
            });
          return r.output;
        },
        ...(h.log ? { log: h.log } : {}),
      }
    : null;
  // a chat with a folder of its own works in it (chat-folder.ts). Around the server's opener only: a turn on a person's computer is opened there
  // a turn's Rewind point waits here until the chat's folder is copied in: taken earlier it holds none of the files, and going back would empty the folder
  const points = new Map<string, () => Promise<void>>();
  const folderOpen = folderDeps
    ? withChatFolder(
        baseOpen,
        folderDeps,
        async (asker) => (await engineAccessFor(h.call, asker)).where === "own",
        async (input) => {
          const take = points.get(input.turnId);
          points.delete(input.turnId);
          await take?.();
        },
      )
    : baseOpen;
  const serverOpen = underOutsideAddress(folderOpen, h.outsideAddress);
  const bareOpen =
    host.session && h.nodes && !host.openSession
      ? routed(serverOpen, {
          call: h.call,
          relay: h.nodes,
          nodeOpener,
          folderOf: folderOfChat(h.call),
          db: ctx.db,
          now: now0,
          spaceName,
          serverName,
          note: (spec, text) =>
            noteLine(
              spec.agent.id,
              spec.asker,
              spec.threadId,
              text === SLEPT_WAIT_LINE
                ? { state: "device_wait", text, threadId: spec.threadId }
                : { state: "note", text },
            ),
          live: (spec, phase) =>
            setupLine?.({
              kind: "step",
              threadId: spec.threadId,
              turnId: spec.turnId,
              agentId: spec.agent.id,
              phase,
              id: `${DEVICE_WAIT_STEP}_${spec.turnId}`,
              name: DEVICE_WAIT_STEP,
              ...(phase === "result" ? { ok: true } : {}),
            }),
        })
      : serverOpen;
  // the Space's AI rule, at the last moment, wrapped once around the one opener: a chat, a background job, a step and a summary all pass it
  const openSession = withSpaceRule(withStop(withAgentLimit(withHidden(bareOpen, h.call), h.call), stop), {
    rule: () => readRule(ctx.db as never),
    // a host that cannot read labels refuses under a label rule, never lets the chat through
    labelOf: async (threadId) => {
      if (!h.chatLabel) throw new Error("this host cannot read chat labels");
      return h.chatLabel(threadId);
    },
  });
  // a Claude Code or Codex chat gets the agent's skills before every turn, so one added mid-chat is there on the next turn
  const skillsDir = host.sandbox?.dataDir ?? host.dataDir;
  const nativeSkills = (o: OpenSession): OpenSession =>
    !host.openSession && skillsDir
      ? withNativeSkills(o, {
          call: h.call,
          homeOf: (spec, driver) =>
            skillHome(
              driver,
              scratchFolder(skillsDir, spec.asker),
              workFolder(skillsDir, spec.asker, spec.threadId, spec.agent.id),
            ),
          ...(opener ? { drop: (threadId: string) => opener.pool.drop(threadId) } : {}),
          ...(h.log ? { log: h.log } : {}),
        })
      : o;
  // what the chat's folder brings, for a Claude Code chat, once its person has trusted it (folder-load.ts)
  const folderBrought = (o: OpenSession): OpenSession =>
    !h.openSession && skillsDir && folderDeps
      ? withFolderBrings(o, {
          read: folderDeps.read,
          ...(h.nodes && host?.session ? { onComputer: async (spec: SessionSpec) => (await folderOfChat(h.call)(spec)) !== null } : {}),
          loadOf: (spec) => loadFolder(scratchFolder(skillsDir, spec.asker), workFolder(skillsDir, spec.asker, spec.threadId, spec.agent.id)),
          ...(opener ? { drop: (threadId: string) => opener.pool.drop(threadId) } : {}),
          ...(folderDeps.say ? { say: folderDeps.say } : {}),
          ...(h.log ? { log: h.log } : {}),
        })
      : o;
  // where a turn runs, in words, for the turn's own context line (one placement read, only for a chat of a person)
  const placementNow = (threadId: string, agentId: string, asker: string): Promise<string | undefined> =>
    // a one-shot job (memory upkeep, the chat title) has no chat to place: asking is refused every time
    threadId.startsWith("oneshot_")
      ? Promise.resolve(undefined)
      : placementOf(
          async () => {
            try {
              return (
                (await h.call("engine.placement.decide", { threadId, agentId, kind: "message" }, asker)) as {
                  placement?: string;
                }
              ).placement;
            } catch {
              return undefined;
            }
          },
          { threadId, agentId, asker },
          (h.now ?? Date.now)(),
        );
  const placeWords = async (spec: SessionSpec): Promise<string | undefined> => {
    const p = await placementNow(spec.threadId, spec.agent.id, spec.asker);
    return p === "device" ? "on the asker's own computer" : p === "host" ? "on the Space's server" : undefined;
  };
  // a goal's Files folder as goal/ in a terminal engine's work folder (goal-folder.ts)
  const goalFolder = (o: OpenSession): OpenSession => (folderDeps ? withGoalFolder(o, folderDeps) : o);
  let stopping = false; // from here a turn whose session ends was cut by the stop, not finished (turn-engine stopping)
  closeOpener = opener
    ? async () => {
        stopping = true;
        await opener.close();
        await Promise.all([...nodeOpeners.values()].map((o) => o.close()));
      }
    : null;
  building ??= (async () => {
    const now = h.now ?? Date.now;
    // an agent's name in words for the rows of the Run tree; "An agent" is no name, so none is given
    const nameOf = async (agentId: string): Promise<string | undefined> => {
      const r = await agentDisplay((cap, input) => h.call(cap, input), agentId);
      return r.name === UNNAMED_AGENT ? undefined : r.name;
    };
    let mirrorRef: ReturnType<typeof createNodeMirror> | null = null;
    const crewWatch = h.postAs
      ? createCrewWatcher({ db: ctx.db, host: h as typeof h & Required<Pick<typeof h, "postAs">>, now, nodeFor: (turnId) => mirrorRef?.nodeFor(turnId), nameOf, swarm: (e) => swarmEnded(swarmDeps(ctx.db, h, now), e) })
      : null;
    const live = h.stream ? coalesceLive(h.stream, { now }) : null;
    setupLine = live;
    // the chat message a turn's reply became, so the reply's Details find its turn (chat.reply_details); a reply without its turn only loses its Details, never the post
    const linkPosted = (e: { threadId: string; turnId: string; messageId: string | null }): void => {
      try {
        if (e.messageId) linkReply(ctx.db, { threadId: e.threadId, turnId: e.turnId, messageId: e.messageId }, now());
      } catch (err) {
        h.log?.("a reply could not be linked to its turn", {
          turnId: e.turnId,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    };
    const audienceDeps = () => ({
      call: h.call,
      mayAll: h.mayAll!,
      ...(h.readsChat ? { readsChat: h.readsChat } : {}),
      ...(h.nothingMissing ? { nothingMissing: h.nothingMissing } : {}),
      ...(h.everyone ? { everyone: h.everyone } : {}),
      ...(h.postAs ? { postAs: (agentId: string, post: unknown) => h.postAs!(agentId, post as never) } : {}),
      newId: () => BRIDGE_PREFIX + mintEngineId("b", now()).slice(2),
      ...(h.log ? { log: h.log } : {}),
    });
    const bridge = h.postAs
      ? createBridge({
          ...(h.mayAll ? { screenWords: (q) => screenAnswer(audienceDeps(), { ...q, keep: true }) } : {}),
          postAs: h.postAs,
          asAsker: completeAsAsker,
          db: ctx.db,
          ruleLine: (threadId, body) => h.call("chat.rule_line", { threadId, body }),
          // somebody paused is still on the chat's list, so the list of active people is asked too; it throws while it is out of date
          ...(h.readsChat && h.everyone
            ? { mayRead: (threadId: string, person: string) => h.everyone!().includes(person) && h.readsChat!([person], { type: "thread", id: threadId }) }
            : {}),
          licenseLine: (threadId, at) => sayLicense(h.call, threadId, at),
          now,
          ...(live ? { soFar: live.soFar } : {}),
          outbox: sqlReplyOutbox(ctx.db, now),
          stream: (e) => {
            if (e.kind === "final" && e.messageId) {
              linkPosted(e);
              void reviewAnswered({ call: h.call }, ctx.db, { threadId: e.threadId, messageId: e.messageId }, now).catch((err) =>
                h.log?.("the reviewer's answer could not be acted on", { threadId: e.threadId, error: err instanceof Error ? err.message : String(err) }),
              );
            }
            // what a subagent said and used is for its record only: it never reaches the live view
            if (e.kind !== "sub") live?.(e);
            crewWatch?.(e);
          },
          addressAsker: (threadId, agentId) => {
            const r = reviewerOf(ctx.db, threadId);
            return r?.kind === "agent" && r.id === agentId;
          },
          ...(h.log ? { log: { warn: h.log } } : {}),
          callAs: (cap, input, person) => h.call(cap, input, person),
          shellOnline: (turn) =>
            shellReachesInternet(
              {
                rule: () => spaceRule(h.call),
                sandbox: async () => (await sandboxPlan()).sandbox.kind,
                placement: async (q) => (await h.call("engine.placement.decide", { threadId: q.threadId, agentId: q.agentId, kind: "message" }, q.asker)) as { placement?: string; nodeId?: string },
              },
              turn,
            ),
        })
      : null;
    // The turn context is built as the asker before each turn (modules/engine/context.ts); what the agent waits on is read off the engine once it exists.
    let running: TurnEngine | null = null;
    // whose key was away while their work waited (key-back.ts)
    const closed = new Set<string>();
    // a chat whose window is nearly full starts a fresh session at the end of a turn (rollover.ts); the account a turn ran on is told at its end (onTurnEnd below)
    const roller = createRoller({
      db: ctx.db,
      engine: () => running,
      compactor: () => compactor,
      ...(h.log ? { log: h.log } : {}),
    });
    const turnContext = createContextBuilder({
      call: h.call,
      computers: (asker) => ({
        here: h.own?.(asker) === true,
        linked: (h.nodes?.devices?.(asker) ?? []).filter((l) => l.home !== undefined).map((l) => l.name ?? "computer"),
      }),
      skills: h.skills ?? capabilitySkills(h.call),
      now,
      ...(h.projectOver ? { projectOver: h.projectOver } : {}),
      ...(h.keysOf ? { keysOf: h.keysOf.bind(h) } : {}),
      ...(h.mayAll ? { closedHere: (threadId: string, asker: string, things: readonly Thing[]) => closedReads(audienceDeps(), things, { threadId, asker }) } : {}),
      handoff: (threadId, agentId, at) =>
        takeHandoff(threadId, agentId) ?? (at.driver ? takingOver(ctx.db, { threadId, agentId, turnId: at.turnId, driver: at.driver }) : undefined),
      digests: {
        get: (t, a) => getDigest(ctx.db, t, a),
        refresh: (o) => {
          if (process.env["VYRE_ROOM_DIGEST"] === "off") return;
          maybeRefreshDigest(
            {
              db: ctx.db,
              call: h.call,
              now,
              ...(h.log ? { log: h.log } : {}),
              complete: (i) => completeAsAsker(h.call, { ...i, agentId: "room-digest" }),
            },
            o,
          );
        },
      },
      waiting: (threadId, agentId) => [
        ...(running?.waiting(threadId) ?? [])
          .filter((w) => w.agentId === agentId)
          .map((w) => `an answer to task ${w.taskId} (a held call needs approval; if the person says to drop it, tasks_snooze with aside true)`),
        ...((): string[] => {
          const line = backgroundLine(ctx.db, threadId);
          return line === null ? [] : [line];
        })(),
      ],
    });
    const asking = runnableAccount(h, ctx.db, placementNow);
    const limitSwitch = createLimitSwitch({
      call: h.call,
      accountFor: (q) => asking({ ...q, mayAsk: true }),
      now,
      ...(h.postAs ? { postAs: h.postAs } : {}),
      ...(h.log ? { log: h.log } : {}),
      paidOk: (q, ref) =>
        ctx.db.all(
          "SELECT 1 AS x FROM engine_paid_ok WHERE thread_id = ? AND agent_id = ? AND ref = ?",
          q.threadId,
          q.agentId,
          ref,
        ).length > 0,
      askToPay: (q, to) => askToPay(h, ctx.db, q, to),
      modelOf: (threadId, agentId) => {
        try {
          return running?.agents(threadId).find((a) => a.id === agentId)?.model;
        } catch {
          return undefined;
        }
      },
      providerOf: async (ref, payer) => {
        const list = (await h.call("engine.accounts.list", {}, payer)) as {
          accounts: Array<{ ref: string; driver: string }>;
        };
        const row = list.accounts.find((a) => a.ref === ref);
        return row ? providerOfDriver(row.driver) : undefined;
      },
    });
    const modelSwitch = createModelSwitch({
      call: h.call,
      db: ctx.db,
      accountFor: runnableAccount(h, ctx.db, placementNow),
      now,
      ...(h.postAs ? { postAs: h.postAs } : {}),
      ...(h.log ? { log: h.log } : {}),
    });
    // every turn is also a node of the Run tree (node-mirror.ts); it never holds a turn up
    const mirror = createNodeMirror({
      call: h.call,
      nameOf,
      runOf: (threadId, qseq) => routineRunOf(ctx, threadId, qseq),
      firstTry: (turnId) => firstTryOf(ctx.db, turnId),
      ...(h.log ? { log: h.log } : {}),
    });
    mirrorRef = mirror;
    const engine = createTurnEngine({
      // the same thing asked over and over with nobody writing is slowed, then stopped and said (agent/src/turn-engine/brake.ts)
      brake: "on",
      hooks: hooksPort,
      holder: `${h.holder}:${mintId("b").slice(2)}`,
      family: h.holder,
      stopping: () => stopping,
      // a checkpoint of the agent's work folder as each CLI turn starts, for Rewind (checkpoints.ts)
      ...(h.dataDir
        ? {
            onTurnStart: async (i: {
              threadId: string;
              turnId: string;
              agentId: string;
              asker: string;
              messageId: string | null;
              threadKind: string;
            }): Promise<void> => {
              // while a rewind is putting this agent's folder back in this chat, its turn start waits here (rewind-gate.ts): the message stays where it is, one plain line says so, and the turn starts by itself when the
              // rewind is over; a rewind that made no progress for minutes is given up on (listed interrupted, with Undo) and the turn starts
              const gate = await turnMayStart(i.threadId, i.agentId, {
                onWait: () =>
                  noteLine(i.agentId, i.asker, i.threadId, {
                    state: "going_back",
                    text: "Going back is still running. Your message will start when it finishes.",
                    threadId: i.threadId,
                  }),
              });
              if (gate === "gave_up")
                noteLine(i.agentId, i.asker, i.threadId, {
                  state: "going_back",
                  text: "Going back stopped responding. It is listed on the chat with Undo.",
                  threadId: i.threadId,
                });
              // a point only where a rewind can be offered: a chat with an agent (not a crew, task, helper or one-shot thread), and a turn that runs on this server. A turn on the person's own computer takes none
              // (the folder it works in is not here): the card says so.
              if (!pointWanted(i.threadKind, await placementNow(i.threadId, i.agentId, i.asker))) return;
              const take = async (): Promise<void> =>
                void (await checkpointTurn({
                  dataDir: h.dataDir!,
                  person: i.asker,
                  thread: i.threadId,
                  agent: i.agentId,
                  turnId: i.turnId,
                  ...(i.messageId ? { messageId: i.messageId } : {}),
                  now: now(),
                }));
              if (!folderDeps) return take();
              points.set(i.turnId, take);
              // a turn that never reaches its engine leaves its entry: the oldest goes
              if (points.size > 500) points.delete(points.keys().next().value as string);
            },
          }
        : {}),
      openSession: withHeldNotes(
        withChatSettings(
          withSpaceKeyTurns(
            withTurnContext(
              goalFolder(folderBrought(
                nativeSkills(
                  withCompaction(
                    withTranscript(
                      withRecall(
                        withFreshTalk(
                          withAudienceReset(withToolLimits(withContextParts(bridge ? bridge.tap(openSession) : openSession), h.call), {
                            db: ctx.db,
                            call: h.call,
                            now,
                            ...(opener ? { drop: (threadId: string) => opener.pool.drop(threadId) } : {}),
                            ...(h.log ? { log: h.log } : {}),
                          }),
                          {
                            db: ctx.db,
                            now,
                            ...(opener ? { drop: (threadId: string) => opener.pool.drop(threadId) } : {}),
                            ...(h.log ? { log: h.log } : {}),
                          },
                        ),
                        h.call,
                        teamLookup,
                      ),
                      h.call,
                      now,
                    ),
                    ctx.db,
                  ),
                ),
              )),
              turnContext,
              async (spec) => runningLine(spec, await placeWords(spec)),
            ),
            {
              call: h.call,
              db: ctx.db,
              now,
              ...(h.postAs ? { postAs: h.postAs } : {}),
              ...(h.log ? { log: h.log } : {}),
            },
          ),
          h.call,
        ),
      ),
      now,
      queue: sqlQueue(ctx.db, now),
      leases: sqlLeases(ctx.db),
      messages: sqlMessages(ctx.db, now),
      ...(ctx.db.batch ? { atomic: ctx.db.batch } : {}),
      waits: sqlWaits(ctx.db),
      journal: sqlJournal(ctx.db, now),
      onStep: (turn) =>
        void swarmStepped(swarmDeps(ctx.db, h, now), turn.threadId).catch((e: unknown) => h.log?.("a swarm helper could not be counted", { error: e instanceof Error ? e.message : String(e) })),
      onUsage: (turn) => {
        noteUse(ctx.db, turn.id, { tokensIn: turn.tokensIn, tokensOut: turn.tokensOut, ...(turn.info?.cacheReadTokens === undefined ? {} : { cachedIn: turn.info.cacheReadTokens }) });
        void mirror.usage(turn);
      },
      // what other nodes of this work told this turn (runs.message.take): handed over at the next step boundary
      takeNotes: async (c) => {
        const id = mirror.nodeFor(c.turnId);
        if (!id) return [];
        const r = (await h.call("runs.message.take", { runId: id })) as {
          messages?: Array<{ body: string; fromName?: string }>;
        };
        return (r.messages ?? []).map((m) => ({
          from: nameTag(m.fromName ?? "A helper") || "A helper",
          body: nodeNoteBody(m.fromName ?? "A helper", m.body),
        }));
      },
      newId: (p) => mintEngineId(p, now()),
      admit: (q) => admission(h, q),
      lostTurn: (row) => lostTurnId(ctx.db, row, () => mintEngineId("trn", now())),
      ...(h.log ? { log: (msg: string, attrs?: Record<string, unknown>) => h.log!(msg, attrs) } : {}),
      resolveAccount: (q) => limitSwitch.resolve(q),
      nextAccount: (q) => limitSwitch.next(q),
      nextModel: async (q) => {
        try {
          return await modelSwitch(q);
        } catch (e) {
          if (typeof (e as { code?: unknown } | null)?.code !== "string")
            h.log?.("the model swap failed", {
              threadId: q.threadId,
              error: e instanceof Error ? e.message : String(e),
            });
          throw e;
        }
      },
      onNoAccount: async (info) => {
        try {
          await unblock(h, ctx.db, info);
        } catch (e) {
          h.log?.("could not open the Unblock task for a turn with no account", {
            threadId: info.threadId,
            asker: info.asker,
            error: e instanceof Error ? e.message : String(e),
          });
          throw e;
        }
      },
      // memory learns from the turn in the background (learn.ts): scheduled here, never awaited, so the reply is not held for it
      onQuestionsLeft: async (turn, blocks) => {
        for (const blockId of blocks) {
          try {
            await takeBackQuestion(h.call, { threadId: turn.threadId, blockId }, turn.asker);
          } catch (err) {
            h.log?.("the question of a stopped turn was not taken back", { blockId, error: err instanceof Error ? err.message : String(err) }); // it stays in its chat
          }
        }
      },
      talkOf: talkReader(ctx.db, h.call, h.log),
      ownThread: async (q) => (await h.call("chat.own_thread", q)) as { where: "thread" | "here" | "gone" },
      generationOf: (threadId, agentId) => generationOf(ctx.db, { threadId, agentId }),
      // a turn parked at its ceiling: one question to the person it runs for, whose answer lets it go on (handlers/checkpoint.ts)
      onCheckpoint: async (turn) => {
        const name = (await nameOf(turn.agentId).catch(() => undefined)) ?? "The agent"; // standard-ok: best effort by design: what failed is already handled, the comment says how
        await raiseCheckpointAsk(h.call, turn, name, mirror.nodeFor(turn.id), (a) => rememberAsk(ctx.db, a, now()));
      },
      onTurnEnd: (turn, account) => {
        if (account && turn.model) {
          try {
            afterChatTurn(ctx.db as never, turn, account.ref, now());
          } catch {
            /* a mark that stays only hides a model a little longer */
          }
        }
        roller.ranOn(turn.id, account);
        learnAfterTurn(h, turn, account);
        titleAfterTurn(h, turn, account);
        chaptersAfterTurn(h, turn, account);
        return meter(h, turn, account);
      },
      onLimits: (account, reading) => recordAccountLimits(ctx.db, account.ref, reading, now()),
      onSpeed: (turn, write) => noteSpeed(ctx.db, turn.id, write),
      // the answer check (gap 6): an answer built on something not everyone in the chat may open goes to the asker privately
      ...(h.mayAll
        ? {
            screenAnswer: async (q: {
              threadId: string;
              turnId: string;
              agentId: string;
              asker: string;
              reply: string;
            }) => {
              const s = await screenAnswer(audienceDeps(), { ...q, line: bridge?.lineOf(q.turnId) }).catch((e: unknown) => {
                settleAnswer(q.turnId, { body: ANSWER_HELD, withheld: true });
                throw e;
              });
              settleAnswer(q.turnId, s);
              if (s.withheld)
                h.log?.("an answer went to its asker privately", {
                  threadId: q.threadId,
                  turnId: q.turnId,
                  agentId: q.agentId,
                  closed: s.closed.map((r) => `${r.type}:${r.id ?? ""}`).slice(0, 20),
                });
              return s;
            },
          }
        : {}),
      // an answer that says a project or an agent is made is compared with what is there, before it is saved
      checkDone: (q) => checkDone({ call: (cap, input) => h.call(cap, input, q.asker), line: (text) => bridge?.addLine(q.turnId, text) }, { ...q, did: turnDidOf(q.threadId, q.agentId) }),
      ...(apiTools
        ? {
            callTool: apiTools.runner,
            ...(apiTools.toolClass ? { toolClass: apiTools.toolClass } : {}),
            ...(apiTools.toolSafety ? { toolSafety: apiTools.toolSafety } : {}),
          }
        : {}),
      // a chat pinned to a computer that is not linked waits in the queue for it: the turn does not start (nothing reads "Working"), the chat says so once, and it starts when the computer links
      ...(h.nodes?.devices
        ? {
            place: (thread: { id: string }) =>
              waitsForComputer(ctx.db, h.nodes, thread.id) ? ("device" as const) : ("host" as const),
          }
        : {}),
    });
    running = engine;
    wakeAgent = helpersWake(engine);
    bindBeforeAct((threadId, agentId) => engine.beforeAct(threadId, agentId));
    // A turn parked because the person's Vault is locked runs once when this host holds their key (the Unlock a person presses lands here): one look at the keys every few seconds, no turn is started to find out.
    if (h.keyOpen ?? h.keyHeld) {
      const held = (h.keyOpen ?? h.keyHeld)!;
      // One try per turn for as long as the key stays: a key that opens nothing would otherwise fail the same turn every few seconds for ever.
      const tried = new Map<string, string>();
      const timer = setInterval(() => {
        for (const [park, asker] of tried) if (!held(asker)) tried.delete(park);
        for (const p of engine.parkedLocked()) {
          const park = `${p.threadId}|${p.agentId}|${p.messageId ?? ""}`;
          if (tried.has(park) || !held(p.asker)) continue;
          for (const q of engine.parkedLocked()) if (q.asker === p.asker) tried.set(`${q.threadId}|${q.agentId}|${q.messageId ?? ""}`, q.asker);
          engine.resumeLocked(p.asker);
        }
        // signing in also starts what waits for a full plan or for a yes to a paid key, without waiting for its hour
        const back = dueAgain(ctx.db, held, closed, ctx.now());
        if (!back.length) return;
        const failed = (e: unknown): void => void h.log?.("waiting work could not start after a sign-in", { error: e instanceof Error ? e.message : String(e) });
        void wakeHeld(ctx, engine, ctx.now()).catch(failed);
        for (const personId of back) void h.call("goals.key_back", { personId }).catch(failed);
      }, 5_000);
      timer.unref?.();
      closeUnlockWatch?.();
      closeUnlockWatch = () => clearInterval(timer);
    }
    // The reviewer seat: after a lead turn completes, the chat's reviewer is asked to check it.
    // Every turn this engine runs is reported to engine.turn.record under the engine's own id, in order per turn, so the turn list, review sampling and the agent's Working status see it.
    const recording = new Map<string, Promise<void>>();
    /** Written for the one who asked. When they may do nothing here any more, the server writes it itself: a turn that ended must never read as running for ever. Writing it twice changes nothing. */
    const recordTurn = (input: Record<string, unknown>, asker?: string): Promise<unknown> =>
      h.call("engine.turn.record", input, asker).catch((e: unknown) => {
        if (asker === undefined) throw e;
        return h.call("engine.turn.record", input);
      });
    const goalWakeIn = (threadId: string, agentId: string, qseq?: number): { goalWake?: string } => {
      const goalWake = goalWakeOf(ctx.db, threadId, agentId, qseq);
      return goalWake === undefined ? {} : { goalWake };
    };
    // every turn is also a node of the Run tree (node-mirror.ts); it never holds a turn up
    const report = (
      turnId: string,
      ev: Extract<
        EngineEvent,
        { type: "turn.started" | "turn.completed" | "turn.failed" | "turn.cancelled" | "turn.waiting" | "turn.resumed" }
      >,
    ): void => {
      const turn = engine.turns().find((t) => t.id === turnId);
      if (!turn) return;
      const phase =
        ev.type === "turn.started"
          ? "started"
          : ev.type === "turn.waiting"
            ? "waiting"
            : ev.type === "turn.completed" || ev.type === "turn.resumed"
              ? "completed"
              : ev.type === "turn.failed"
                ? "failed"
                : "cancelled";
      const input = {
        threadId: turn.threadId,
        turnId,
        agentId: turn.agentId,
        phase,
        qseq: turn.qseq,
        asker: turn.asker,
        ...(turn.model ? { model: turn.model } : {}),
        ...(phase === "started" ? {} : { tokensIn: turn.tokensIn, tokensOut: turn.tokensOut }),
        // what the reply's Details show: the engine and account it ended on, and what the turn engine saw (reply-info.ts)
        ...(phase !== "started" && turn.info
          ? {
              info: turn.info,
              ...(turn.info.account ? { engine: turn.info.account.driver, accountRef: turn.info.account.ref } : {}),
            }
          : {}),
        ...(ev.type === "turn.failed"
          ? {
              code: ev.code,
              ...(ev.message ? { message: ev.message.slice(0, 500) } : {}),
              ...(ev.resetsAt !== undefined ? { resetsAt: ev.resetsAt } : {}),
              ...(ev.waits !== undefined ? { waits: ev.waits } : {}),
            }
          : {}),
        // why a cancelled turn was stopped travels to the kernel event, so its readers can tell a person's Stop from a daemon stopping (reason closing): the terminal interrupts only the first
        ...(ev.type === "turn.cancelled" && typeof ev.reason === "string" ? { reason: ev.reason } : {}),
        // who stopped it travels with it: the turn's record names them (engine.turn.get), as the chat's stopped line does
        ...(ev.type === "turn.cancelled" && ev.stoppedBy ? { stoppedBy: ev.stoppedBy } : {}),
        // read now, before the agent's next turn can begin: the end of this one counts only for the goal wake-up it belongs to
        // what a person's own request changed (names only): Automations notices the same work done again
        ...(ev.type === "turn.completed" && ev.did ? { did: ev.did } : {}),
        ...(phase === "completed" || phase === "failed" ? goalWakeIn(turn.threadId, turn.agentId, turn.qseq) : {}),
      };
      if (phase === "completed" || phase === "failed" || phase === "cancelled") holdOff(turn.threadId, turn.agentId);
      void mirror.turn(turn, phase, {
        ...(ev.type === "turn.failed" ? { code: ev.code, message: ev.message, waits: ev.waits } : {}),
        ...(ev.type === "turn.cancelled" && typeof ev.reason === "string" ? { reason: ev.reason } : {}),
        ...(ev.type === "turn.waiting" && "taskId" in ev
          ? { taskId: ev.taskId, ...(ev.runId ? { runId: ev.runId } : {}), ...(ev.tool ? { tool: ev.tool } : {}) }
          : {}),
      });
      const done = (recording.get(turnId) ?? Promise.resolve())
        .then(() => recordTurn(input, turn.asker))
        .then(
          () => undefined,
          (err: unknown) => {
            h.log?.("a turn could not be recorded", {
              turnId,
              phase,
              error: err instanceof Error ? err.message : String(err),
            });
          },
        );
      recording.set(turnId, done);
      if (phase !== "started")
        void done.then(() => {
          if (recording.get(turnId) === done) recording.delete(turnId);
          // the answer is saved: is a step of what was asked still open? (keep-on.ts)
          // every caller of ensureRuntime gives its whole context, as the wake above needs too
          keepOn(keepOnDeps(ctx as EngineCtx, engine, h), turn.threadId).catch((err: unknown) =>
            h.log?.("open steps could not be looked at after a turn", { threadId: turn.threadId, error: err instanceof Error ? err.message : String(err) }),
          );
        });
    };
    // the chats waiting for a computer, so the line is said once per wait and the right ones start when a computer links
    const waitingFor = new Set<string>();
    h.nodes?.onDevice?.((link, up) => {
      forgetPlacement(); // a computer linked or dropped: where chats run may have changed
      if (!up || link.engines.length === 0) return;
      for (const threadId of [...waitingFor]) {
        if (waitsForComputer(ctx.db, h.nodes, threadId)) continue;
        waitingFor.delete(threadId);
        try {
          engine.kick(threadId);
        } catch {
          /* not open here any more: its next message opens it */
        }
      }
    });
    // one question to the person a stopped wake was for (handlers/brake-ask.ts)
    const sayStopped = (stop: Parameters<typeof raiseBrakeAsk>[1]): void =>
      void (async () => {
        const name = (await nameOf(stop.agentId).catch(() => undefined)) ?? "The agent"; // standard-ok: best effort by design: the question still goes out, without the name
        await raiseBrakeAsk(h.call, stop, name, (a) => rememberAsk(ctx.db, a, now()));
      })().catch((e: unknown) => h.log?.("a stopped agent was not told to anyone", { threadId: stop.threadId, error: e instanceof Error ? e.message : String(e) }));
    engine.subscribe((ev) => {
      if (ev.type === "agent.handoff" && ev.to === "device") {
        if (waitingFor.has(ev.threadId)) return;
        waitingFor.add(ev.threadId);
        const row = engine.queue(ev.threadId).find((q) => q.state === "queued");
        if (row)
          noteLine(
            row.agentId,
            row.from.startsWith("usr_")
              ? row.from
              : (waitsForComputer(ctx.db, h.nodes, ev.threadId)?.person ?? row.from),
            ev.threadId,
            { state: "device_wait", text: DEVICE_WAIT_LINE, threadId: ev.threadId },
          );
        return;
      }
      if (ev.type === "wake.braked") {
        h.log?.(ev.applied ? "a repeated wake-up was held back" : "a repeated wake-up would have been held back", { ...ev });
        // stopped, and the first stopped one: the person it was for reads it once (handlers/brake-ask.ts)
        if (ev.applied && ev.first) sayStopped({ ...ev, times: ev.times! });
        return;
      }
      // a turn that takes up a card's answer carries the routine run that asked (handlers/routine-run.ts)
      const followAnswer = async (turnId: string): Promise<void> => {
        const turn = engine.turns().find((t) => t.id === turnId);
        if (!turn) return;
        await carryRoutineAnswer(ctx, { call: h.call, ...(h.log ? { log: h.log } : {}) }, turn.threadId, turn.qseq).catch((e: unknown) =>
          h.log?.("a routine run did not follow its answer", { threadId: turn.threadId, error: e instanceof Error ? e.message : String(e) }),
        );
      };
      if ((ev.type === "turn.started" || ev.type === "turn.waiting") && "turnId" in ev) void followAnswer(ev.turnId);
      if (ev.type === "turn.started") {
        const turn = engine.turns().find((t) => t.id === ev.turnId);
        if (turn) noteNextAnswer(turn.threadId, turn.agentId, turn.startedAt ?? now0());
        if (turn)
          void dropStopCards(h.call, ctx.db, turn.threadId, turn.agentId, turn.qseq).catch((e: unknown) =>
            h.log?.("an old stop card was not taken back", { threadId: turn.threadId, error: e instanceof Error ? e.message : String(e) }),
          );
      }
      if (ev.type === "wake.queued") return carryRoutineRun(ctx, ev.threadId, ev.turnId, ev.qseq);
      if (ev.type === "routine.folded") {
        // the run's row is written right after wake() returns, and the fold can be said before that: finish it on a later turn of the loop, and once more if the row was not there yet
        const finish = (again: boolean): void => {
          void finishRoutineRun(
            ctx,
            { call: h.call, ...(h.log ? { log: h.log } : {}) },
            {
              type: "turn.failed",
              turnId: `fold:${ev.threadId}:${ev.qseq}`,
              threadId: ev.threadId,
              qseq: ev.qseq,
              code: ev.code,
              message: ev.message ?? `Not run: ${ev.code} (the chat is waiting for the person to put it right).`,
            } as Parameters<typeof finishRoutineRun>[2],
            () => ev.qseq,
          )
            .then((done) => {
              if (done === null && again) setTimeout(() => finish(false), 500).unref?.();
            })
            .catch((err) =>
              h.log?.("a routine run was not finished", {
                threadId: ev.threadId,
                error: err instanceof Error ? err.message : String(err),
              }),
            );
        };
        setTimeout(() => finish(true), 0).unref?.();
        return;
      }
      // its request is on a card another turn waits on: a routine's run is not done with it (handlers/routine-run.ts)
      if (ev.type === "turn.asked_elsewhere") {
        const qseq = engine.turns().find((x) => x.id === ev.turnId)?.qseq;
        if (qseq !== undefined) noteUnmet(ctx, ev.threadId, qseq);
        return;
      }
      // a stopped turn's card goes back, so a yes pressed after Stop does nothing
      if (ev.type === "turn.cancelled" && ev.heldTaskId !== undefined) {
        const taskId = ev.heldTaskId;
        // a turn that waits for the answer to its question waits on the question itself: that goes back in its chat, for the person who pressed Stop
        const back = taskId.startsWith("blk_")
          ? takeBackQuestion(h.call, { threadId: ev.threadId, blockId: taskId }, ev.stoppedBy?.id.startsWith("usr_") ? ev.stoppedBy.id : (ev.asker ?? ""))
          : h.call("tasks.withdraw", { taskId, note: "Stopped before it was answered." });
        void back.catch((err: unknown) =>
          h.log?.("the card of a stopped turn was not taken back", { taskId, error: err instanceof Error ? err.message : String(err) }),
        );
      }
      if (ev.type === "turn.cancelled" && ev.stoppedSince !== undefined) {
        const at = { threadId: ev.threadId, agentId: ev.agentId, since: ev.stoppedSince, now: now0() };
        void takeBackCards(h.call, at).catch((err: unknown) =>
          h.log?.("the cards of a stopped turn were not taken back", { ...at, error: err instanceof Error ? err.message : String(err) }),
        );
      }
      if (ev.type === "turn.started") waitingFor.delete(ev.threadId);
      // a message for an agent that runs outside Vyre waits in its queue: the owner's only, the queue checks that
      if (ev.type === "agent.outside_asked") {
        void h
          .call("agents.outside.enqueue", {
            agentId: ev.agentId,
            kind: "mention",
            threadId: ev.threadId,
            messageId: ev.messageId,
            ...outsideAsk(ev),
            text: ev.body,
          })
          .catch((err: unknown) =>
            h.log?.("a message for an outside agent was not queued", {
              threadId: ev.threadId,
              error: err instanceof Error ? err.message : String(err),
            }),
          );
        return;
      }
      if (ev.type === "turn.started") {
        awake.up();
        clearReads(ev.threadId, ev.agentId, ev.asker);
        h.turns?.(awake.running());
      }
      // a turn a dead host left (host_lost, or a stopped one recover closes: only recover sets asker on turn.cancelled) never counted up here, so it does not count down
      else if (
        ev.type === "turn.completed" ||
        (ev.type === "turn.cancelled" && ev.asker === undefined) ||
        (ev.type === "turn.failed" && ev.code !== "host_lost" && ev.code !== "host_resumed") ||
        (ev.type === "turn.waiting" && ev.reason === "approval")
      ) {
        awake.down();
        h.turns?.(awake.running());
      }
      // a turn a dead host left is not in this engine's rows: its record is closed from what recover() knows, so the turn list, Try again and the agent's Working status are right
      if (ev.type === "turn.failed" && (ev.code === "host_lost" || ev.code === "host_resumed")) {
        void mirror.turn(
          { id: ev.turnId, threadId: ev.threadId, agentId: ev.agentId, ...(ev.asker ? { asker: ev.asker } : {}) },
          "failed",
          { code: ev.code, message: "The server stopped while this turn was working." },
        );
        void recordTurn(
          {
            threadId: ev.threadId,
            turnId: ev.turnId,
            agentId: ev.agentId,
            phase: "failed",
            qseq: ev.qseq ?? 0,
            ...(ev.asker ? { asker: ev.asker } : {}),
            code: ev.code,
            ...goalWakeIn(ev.threadId, ev.agentId, ev.qseq),
          },
          ev.asker,
        ).catch((err: unknown) =>
          h.log?.("a lost turn could not be recorded", {
            turnId: ev.turnId,
            error: err instanceof Error ? err.message : String(err),
          }),
        );
      } else if (ev.type === "turn.cancelled" && ev.asker !== undefined) {
        // a stopped turn a dead host left: its record is closed as cancelled from what recover() knows, as host_lost is above
        void mirror.turn({ id: ev.turnId, threadId: ev.threadId, agentId: ev.agentId, asker: ev.asker }, "cancelled", {
          reason: ev.reason,
        });
        void recordTurn(
          {
            threadId: ev.threadId,
            turnId: ev.turnId,
            agentId: ev.agentId,
            phase: "cancelled",
            qseq: ev.qseq ?? 0,
            asker: ev.asker,
            ...(ev.reason ? { reason: ev.reason } : {}),
            ...(ev.stoppedBy ? { stoppedBy: ev.stoppedBy } : {}),
          },
          ev.asker,
        ).catch((err: unknown) =>
          h.log?.("a stopped turn could not be recorded", {
            turnId: ev.turnId,
            error: err instanceof Error ? err.message : String(err),
          }),
        );
      } else if (
        ev.type === "turn.started" ||
        ev.type === "turn.completed" ||
        ev.type === "turn.failed" ||
        ev.type === "turn.cancelled" ||
        ev.type === "turn.resumed" ||
        (ev.type === "turn.waiting" && ev.reason === "approval")
      )
        report(ev.turnId, ev);
      // a goal check-in refused because the sign-in was closed is not a queued message: its person is remembered here, so their sign-in starts it
      if (ev.type === "turn.failed" && ev.code === "paid_fallback") {
        const who = engine.turns().find((t) => t.id === ev.turnId)?.asker;
        const held = h.keyOpen ?? h.keyHeld;
        if (who && held && !held(who)) closed.add(who);
      }
      // a sign-in the turn found missing or refused: the account reads "Sign in again" in Settings (the person's own subscription account only; the Vault decides)
      if (
        ev.type === "turn.failed" &&
        (ev.code === "engine.signin_missing" ||
          ev.code === "engine.signin_unopenable" ||
          ev.code === "provider.auth_failed") &&
        ev.account?.ref
      ) {
        const who = engine.turns().find((t) => t.id === ev.turnId)?.asker;
        void h
          .call(
            "providers.mark_signin_needed",
            {
              handle: ev.account.ref.startsWith("#") ? ev.account.ref : `#${ev.account.ref}`,
              ...(ev.code === "engine.signin_unopenable" ? { why: "unopenable" } : {}),
            },
            who,
          )
          .catch((err: unknown) =>
            h.log?.("an account could not be marked as needing a sign-in", {
              turnId: ev.turnId,
              error: err instanceof Error ? err.message : String(err),
            }),
          );
      }
      // an agent's answer was saved, and its work is over with it: the routine run it was for ends now. After this save, so what is read is what stays.
      if (ev.type === "message.received" && ev.authorId.startsWith("agt_"))
        setImmediate(() => {
          void settleRoutineRuns(ctx, { call: h.call, ...(h.log ? { log: h.log } : {}) }, ev.threadId).catch((err) =>
            h.log?.("a routine run was not finished", {
              threadId: ev.threadId,
              error: err instanceof Error ? err.message : String(err),
            }),
          );
        });
      // work that waits for a full AI plan is not over: its routine run and its task end with the try that ends it
      if (
        ev.type === "turn.completed" ||
        (ev.type === "turn.failed" && ev.waits === undefined) ||
        ev.type === "turn.cancelled"
      ) {
        // a routine's run ends with the turn it woke (handlers/routine-run.ts)
        void followAnswer(ev.turnId).then(() =>
          finishRoutineRun(
            ctx,
            { call: h.call, ...(h.log ? { log: h.log } : {}) },
            ev as Parameters<typeof finishRoutineRun>[2],
            (id) => engine.turns().find((t) => t.id === id)?.qseq,
          ),
        ).catch((err) =>
          h.log?.("a routine run was not finished", {
            threadId: ev.threadId,
            error: err instanceof Error ? err.message : String(err),
          }),
        );
        void onTurnEnded(ctx, { call: h.call, now, ...(h.log ? { log: h.log } : {}) }, engine, ev).catch((err) =>
          h.log?.("a task baton check failed", {
            threadId: ev.threadId,
            error: err instanceof Error ? err.message : String(err),
          }),
        );
      }
      // a send held for a yes parks the turn: the automatic reviewer reads it while it waits
      if (ev.type === "turn.waiting" && ev.reason === "approval")
        void reviewAfter({ call: h.call }, ctx.db, engine, ev, () => mintEngineId("msg", now())).catch((err) =>
          h.log?.("the reviewer could not be asked", { threadId: ev.threadId, error: err instanceof Error ? err.message : String(err) }),
        );
      if (ev.type !== "turn.completed") return;
      void roller.afterTurn(ev).catch((err) =>
        h.log?.("the rollover check failed", {
          threadId: ev.threadId,
          error: err instanceof Error ? err.message : String(err),
        }),
      );
      void reviewAfter({ call: h.call, ...(h.postAs ? { postAs: h.postAs } : {}) }, ctx.db, engine, ev, () =>
        mintEngineId("msg", now()),
      ).catch((err) =>
        h.log?.("the reviewer could not be asked", {
          threadId: ev.threadId,
          error: err instanceof Error ? err.message : String(err),
        }),
      );
    });
    detachBridge = bridge?.attach(engine) ?? null;
    endCliTurn = (threadId, agentId, reason) => void engine.pauseCli(threadId, { agentId, reason });
    h.extend?.(engine);
    completer = (i) => oneShot(openSession, i, now);
    dropWarm = opener ? (threadId: string) => opener.pool.drop(threadId) : null;
    // an edit, a delete, an erased chat or a purge closes the warm engine processes of that chat: a program must not go on with words that were taken back
    bindHeldNotes(ctx.db, now);
    onConversationErased(opener ? (threadId: string) => void opener.pool.drop(threadId) : null);
    // and the open chat forgets the words in its own memory: the next turn reads the chat as it now is
    onMessageChanged((threadId, messageId, body) => engine.forgetMessage(threadId, messageId, body));
    onThreadReload((threadId) => engine.reloadMessages(threadId));
    compactor = createCompactor({
      db: ctx.db,
      call: h.call,
      engine: () => running,
      resolve: (q) => resolveOne(h, q),
      open: openSession,
      now,
      ...(opener ? { dropSessions: (threadId: string) => opener.pool.drop(threadId) } : {}),
      ...(h.postAs ? { postAs: h.postAs } : {}),
      ...(h.log ? { log: h.log } : {}),
    });
    bindEngine(engine);
    bindOpener(opener);
    bindStepOpen(openSession);
    bindBridge(bridge);
    // the answers a dead host had not posted yet go first, so they stand in the chat before what is picked up again
    bridge?.resend();
    // what an engine of a dead host left that this computer would run by itself; an engine start tries again and refuses when it can not
    if (h.dataDir)
      try {
        settleLeft(fs.realpathSync(h.dataDir), (of, asides) => tellAside?.(of, asides));
      } catch (e) {
        h.log?.("what a stopped engine left could not be looked at", { error: e instanceof Error ? e.message : String(e) });
      }
    // threads with work a dead host left: queued or running rows with no live lease
    await recoverStale(ctx, engine, ["queued", "running", "stopping"]);
    // a host that died in the moment of a stop never asked
    for (const stop of unaskedStops(ctx.db)) sayStopped(stop);
    // swarms go on where they were; a helper that was lost counts as one failed try
    void recoverSwarms(swarmDeps(ctx.db, h, now)).catch((e) => h.log?.("swarms could not be picked up after a restart", { error: e instanceof Error ? e.message : String(e) }));
    // the routine runs whose turn was over, and which the dead host did not say so to
    void settleRoutineRuns(ctx, { call: h.call, ...(h.log ? { log: h.log } : {}) }).catch((e) =>
      h.log?.("routine runs could not be settled after a restart", { error: e instanceof Error ? e.message : String(e) }),
    );
    void closeNoAccountTasks(ctx.db).catch((e) =>
      h.log?.("the no-account sweep failed", { error: e instanceof Error ? e.message : String(e) }),
    );
    // the tasks agents hold pick up from their own state after a restart
    void resumeTasks(ctx, { call: h.call, ...(h.log ? { log: h.log } : {}) }, engine).catch((e) =>
      h.log?.("tasks could not be picked up after a restart", { error: e instanceof Error ? e.message : String(e) }),
    );
    return engine;
  })().catch((e) => {
    building = null;
    throw e;
  });
  return building;
}

/**
 * Threads with work a dead host left: rows still marked running (or queued) whose lease nobody beats any more. At boot this runs once, but a restart inside the lease's 20 seconds finds the dead host's lease still
 * alive and recover() answers false, so the sweep runs again from the periodic job until the lease has run out. A turn this host is running keeps its own lease, so it is never touched.
 */
export async function recoverStale(
  ctx: Pick<EngineCtx, "db">,
  engine: TurnEngine,
  states: readonly string[] = ["running", "stopping"],
  /** only this chat: a second try for work that waits too long (handoffs.ts) */
  onlyThread?: string,
): Promise<void> {
  const marks = states.map(() => "?").join(", ");
  const stale = ctx.db.all(
    `SELECT thread_id, MIN(from_principal) AS person FROM engine_thread_queue WHERE state IN (${marks})${onlyThread === undefined ? "" : " AND thread_id = ?"} GROUP BY thread_id`,
    ...states,
    ...(onlyThread === undefined ? [] : [onlyThread]),
  ) as Array<{ thread_id: string; person: string }>;
  for (const r of stale) {
    let person: string | undefined = r.person;
    // A person who can no longer act here (removed or suspended while the server was stopping: their departure reached the engine only after the restart) has their queued work dropped, with the
    // reason in the log; the work of the others in the chat is picked up as one of them. Before, the thread was never opened for them and their rows waited for ever, silently.
    for (let i = 0; i < 8 && person; i++) {
      try {
        await open(ctx as EngineCtx, r.thread_id, asPerson(ctx.db, r.thread_id, person));
        engine.recover(r.thread_id);
        break;
      } catch (e) {
        const code = String(
          (e as { error?: { code?: unknown }; code?: unknown } | null)?.error?.code ??
            (e as { code?: unknown } | null)?.code ??
            "",
        );
        if (!person.startsWith("usr_") || !(code === "permission.suspended" || code.startsWith("auth."))) break; // not active: removed or suspended (kernel "suspended")   // a thread that cannot be opened now for another reason is opened by its next message
        const dropped = ctx.db.run(
          `UPDATE engine_thread_queue SET state = 'cancelled' WHERE thread_id = ? AND from_principal = ? AND state IN (${marks})`,
          r.thread_id,
          person,
          ...states,
        ).changes;
        host?.log?.("a queued turn was not run: the person who asked for it can no longer use this Space", {
          threadId: r.thread_id,
          person,
          code,
          dropped,
        });
        person =
          (
            ctx.db.all(
              `SELECT MIN(from_principal) AS person FROM engine_thread_queue WHERE thread_id = ? AND state IN (${marks})`,
              r.thread_id,
              ...states,
            )[0] as { person?: string | null } | undefined
          )?.person ?? undefined;
      }
    }
  }
}

/** Start the work whose wait for a full AI plan is over. A chat this server does not have open yet is opened first. */
export async function wakeHeld(ctx: Pick<EngineCtx, "db">, engine: TurnEngine, now: number): Promise<string[]> {
  const due = ctx.db.all(
    "SELECT DISTINCT thread_id FROM engine_thread_queue WHERE state = 'queued' AND held_until IS NOT NULL AND held_until <= ? ORDER BY held_until LIMIT 200",
    now,
  ) as Array<{ thread_id: string }>;
  const started: string[] = [];
  for (const { thread_id: threadId } of due) {
    await recoverStale(ctx, engine, ["queued"], threadId);
    try {
      engine.kick(threadId);
      started.push(threadId);
    } catch (e) {
      // the chat could not be opened: the next look tries again, and the hand-off sweep tells a person when it stays so
      host?.log?.("work whose wait is over could not start yet", {
        threadId,
        error: e instanceof Error ? e.message : String(e),
      });
    }
  }
  return started;
}

/** Who a job of the host reads a thread as. A private chat answers only to its people, so the host asks as the person the work was for, else the person whose turn ran there last. */
function asPerson(
  db: Db,
  threadId: string,
  hint: string | undefined,
): ((threadId: string) => Promise<unknown>) | undefined {
  const h = host;
  if (!h) return undefined;
  ensureExtra(db);
  const person = hint?.startsWith("usr_")
    ? hint
    : (
        db.all(
          "SELECT asker FROM engine_turns WHERE thread_id = ? AND asker LIKE 'usr%' ORDER BY started_at DESC LIMIT 1",
          threadId,
        ) as Array<{ asker?: string }>
      )[0]?.asker;
  return person ? (id) => h.call("threads.get", { threadId: id }, person) : undefined;
}

/** Open a thread for a job of the host, read as the person it is for. */
export const openAs = (ctx: EngineCtx, threadId: string, person: string): Promise<TurnEngine> =>
  open(ctx, threadId, asPerson(ctx.db, threadId, person));

/** Make sure the thread a parked turn waits in is open on this host. */
export async function openFor(ctx: EngineCtx, taskId: string): Promise<void> {
  const w = (
    ctx.db.all("SELECT thread_id, asker FROM engine_waits WHERE task_id = ?", taskId) as Array<{
      thread_id: string;
      asker: string;
    }>
  )[0];
  if (w) await open(ctx, w.thread_id, asPerson(ctx.db, w.thread_id, w.asker));
}

/** The record a queue row's turn has, else a new id for one: recover() needs one id to say everything about a lost turn under. */
export function lostTurnId(
  db: Db,
  row: { threadId: string; qseq: number; turnId?: string },
  mint: () => string,
): string {
  if (row.turnId !== undefined) return row.turnId;
  ensureExtra(db);
  const r = (
    db.all(
      "SELECT turn_id FROM engine_turns WHERE thread_id = ? AND COALESCE(row_qseq, qseq) = ? ORDER BY started_at DESC LIMIT 1",
      row.threadId,
      row.qseq,
    ) as Array<{ turn_id: string }>
  )[0];
  return r?.turn_id ?? mint();
}

/**
 * A paused agent takes no turn, a deleted one is gone, and nothing runs for a person who may no longer ask (removed or suspended: every call made as them is refused "suspended"). The agents module
 * answers as the person the turn is for; when it cannot answer at all, the turn does not run (it fails closed: a turn the server cannot check is not one it runs on someone's word).
 */
async function admission(
  h: EngineHostSeam,
  q: { threadId: string; agentId: string; asker: string; wake?: string },
): Promise<{ code: string; message: string } | null> {
  type Status = { status?: string; reason?: string };
  const statusFor = async (person: string): Promise<Status> =>
    (await h.call("agents.status", { agentId: q.agentId }, person)) as Status;
  let status: Status;
  try {
    status = await statusFor(q.asker).catch((e: unknown) => {
      // somebody's own agent, brought into a chat with others: to them it is not there, and in that chat it answers them while a person who may use it is still in it. That person is asked how it is
      const there = (e as { error?: { code?: string } } | null)?.error?.code === "validation.not_found" ? h.agentPersonIn?.(q.threadId, q.agentId) : undefined;
      if (there === undefined || there === q.asker) throw e;
      return statusFor(there);
    });
  } catch (e) {
    const code = String((e as { error?: { code?: string } } | null)?.error?.code ?? "");
    if (code === "validation.not_found") return { code: "agent_gone", message: "That agent is not here any more." };
    // the kernel refuses every call of a principal who is not active (removed or suspended) with "suspended"; one it does not know at all is not a member
    if (code === "permission.suspended" || code.startsWith("auth."))
      return {
        code: "asker_gone",
        message: "The person who asked for this can no longer use this Space, so it did not run.",
      };
    // a refusal about the agent itself (the person may not see it: a chat with someone's own agent in it) is an answer, and the turn goes on as it always did; no answer at all fails closed
    if (code.startsWith("permission.")) return null;
    return {
      code: "agent_unchecked",
      message: "Vyre could not check this agent just now, so the turn did not run. Send the message again in a moment.",
    };
  }
  if (status.status === "paused" && status.reason === OWNER_LEFT)
    return { code: "agent_owner_left", message: "This agent is paused, the person it belonged to has left." };
  return status.status === "paused"
    ? { code: "agent_paused", message: status.reason ?? "This agent is paused." }
    : q.wake === undefined
      ? null
      : shutOut(h, { threadId: q.threadId, asker: q.asker, wake: q.wake });
}

/**
 * Work that goes on by itself (after a wait, a helper, an answer) reads the chat as the person it is for. When they may not open it any more it does not go on. Handed-over work and goals are let through:
 * who a task is for need not be in the chat it is done in, and both ask in their own way before they wake an agent.
 */
async function shutOut(h: EngineHostSeam, q: { threadId: string; asker: string; wake: string }): Promise<{ code: string; message: string } | null> {
  if (/^(task|goal|job):/.test(q.wake)) return null;
  try {
    await h.call("threads.get", { threadId: q.threadId }, q.asker);
    return null;
  } catch (e) {
    const code = String((e as { error?: { code?: string } } | null)?.error?.code ?? "");
    if (code !== "validation.not_found" && !code.startsWith("permission."))
      return { code: "agent_unchecked", message: "Vyre could not check this chat just now, so the turn did not run. Send the message again in a moment." };
  }
  // the chat of a task is open to those who work on it; the person it is done for may be somebody else
  const own = (await h.call("threads.get", { threadId: q.threadId }).catch(() => null)) as { thread?: { scopeType?: string } } | null;
  return own?.thread?.scopeType === "task" ? null : { code: "asker_out", message: ASKER_OUT };
}

/** Said in the chat, and on the turn, when work does not go on because its person is not in the chat any more. */
export const ASKER_OUT = "The agent did not go on, because the person who asked for this can no longer open this chat.";

/** Says that line in the chat when its person can not open it any more. True when it was said. */
export const tellShutOut =
  (h: EngineHostSeam) =>
  async (threadId: string, person: string): Promise<boolean> => {
    if (h.readsChat?.([person], { type: "thread", id: threadId }) !== false) return false;
    await h.call("chat.rule_line", { threadId, body: ASKER_OUT });
    return true;
  };

type MovedBy = { id: string; kind: string; actingFor?: string };

/** The person answered an Unblock (the task is done): wake the agent that had no account, in the same thread. */
export async function wakeAfterUnblock(ctx: EngineCtx, taskId: string, by?: MovedBy): Promise<boolean> {
  const row = (
    ctx.db.all("SELECT thread_id, agent_id, asker, paid_ref, row_qseq FROM engine_unblock WHERE task_id = ?", taskId) as Array<{
      thread_id: string;
      agent_id: string;
      asker: string;
      paid_ref: string | null;
      row_qseq: number | null;
    }>
  )[0];
  if (!row) return false;
  const asker = row.asker;
  // the engine first: while the server stops, the event is kept with its row, so the next start wakes the agent (deleting the row first lost both)
  const engine = await ensureRuntime(ctx);
  if (!engine) keepForRestart(ctx);
  ctx.db.run("DELETE FROM engine_unblock WHERE task_id = ?", taskId);
  // a yes to pay is the key owner's own press: not another person's, and not an agent's in their name
  const theirs = by?.kind === "person" && by.id === asker && (by.actingFor === undefined || by.actingFor === asker);
  if (row.paid_ref && theirs)
    ctx.db.run(
      "INSERT OR REPLACE INTO engine_paid_ok (thread_id, agent_id, ref, by_person, at) VALUES (?, ?, ?, ?, ?)",
      row.thread_id,
      row.agent_id,
      row.paid_ref,
      asker,
      ctx.now(),
    );
  if (!engine) return false;
  await open(ctx, row.thread_id, asPerson(ctx.db, row.thread_id, asker));
  // a yes to a paid key starts what waited for it, each once; with nothing waiting the agent is woken to carry on
  if (!row.paid_ref || engine.releaseHeld(row.thread_id, { agentId: row.agent_id }) === 0)
    engine.wake(row.thread_id, row.agent_id, { about: helloOwed(ctx.db, row.thread_id, row.agent_id) ? HELLO : `unblock:${taskId}`, from: asker, ...(row.row_qseq === null ? {} : { after: [row.row_qseq] }) });
  return true;
}

bindRuntimeApi({ engineHost, completerOf, ensureRuntime });

/** What keep-on.ts needs of this host. */
export const keepOnDeps = (ctx: EngineCtx, engine: TurnEngine, host: EngineHostSeam): KeepOnDeps => ({
  ctx,
  engine,
  call: (cap, input, as) => host.call(cap, input, as),
  chat: { ...waitChat(host, (threadId, person) => openAs(ctx, threadId, person)), tellShutOut: tellShutOut(host) },
  ...(host.postAs ? { postAs: host.postAs } : {}),
  ...(host.log ? { log: host.log } : {}),
});
