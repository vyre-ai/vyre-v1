// Turn engine (ARCH 6.2, changed 14 Nov 2026): at most one turn runs per AGENT per thread. Agents asked together (one message that tags several, or all) run together; a second turn of the same agent waits in thread_queue, in order.
// A message is routed with lib/route.ts (the same function the composer uses), each responder is queued, and a worker holding the thread lease starts every queued turn whose agent is free.
// A message from the person whose turn it is, while the same agent is working, is steering: injected at the next step boundary, never a second concurrent turn of that agent. Anyone else's waits for its own turn: the running session
// holds that person's access, so another's words must not act on it.
// An interrupt (stop and send) cancels every running turn now and runs the new message first. runTurn catches everything: a failed thread accepts the next message as a fresh turn.
// A tool call held at the Gate parks the turn (turn.waiting { task }, state waiting); resume() queues the wake that continues it once the task is answered.
// Messages and waits sit behind MessageStore and WaitStore, so a second host that takes the thread over (recover) replays the same bodies.
import { addOwnResult, addResult, type ContextParts } from "./context-parts.ts";
import { createFinish } from "./finish.ts";
import type { CheckDone } from "./finish.ts";
import { HELLO, HELLO_NOTE } from "./hello.ts";
import { aboutAgain, ACT_LATER, ACT_MOVED, ACT_STOPPED, HOME, HOME_NOTE, HOME_OPENING, isHome, jobOf, leftForThread, MOVED_NOTE, OWN_THREAD, stoppedOpening, withoutMoved } from "./home-turn.ts";
import { canonical, shortHash } from "../tools/fill.ts";
import { invalidateReads } from "../tools/reads-epoch.ts";
import { ASKED_ELSEWHERE_CODE } from "../../../lib/asked-elsewhere.ts";
import { plainToolWords } from "../../../lib/plain-words.ts";
import { nextDepth, route } from "../../../lib/route.ts";
import { payLine } from "../accounts/paid.ts";
import { brake } from "./brake.ts";
import { createMemoryQueue } from "./queue.ts";
import type { QueueStore } from "./queue.ts";
import { HEARTBEAT_MS, createMemoryLeases } from "./lease.ts";
import { budgetHoldUntil, busyHoldUntil, holdUntil, isNews } from "./hold.ts";
import { AI_PAUSED, GOAL_BUDGET, GOAL_BUDGET_BUSY } from "../../../lib/words/failure.ts";
import { createMemoryJournal, limitNote, MAY_BE_DONE, mayBeDone, planResume, resumeNote, scrubInput, summaryOf, takenOver, untoldKey, untoldNote, untoldOf, didKey } from "./journal.ts";
import { didOf, jobKey, keepJob } from "./jobs.ts";
import type { JournalEntry, JournalStore, ResumePlan, Safety } from "./journal.ts";
import type { LeaseStore } from "./lease.ts";
import { createMemoryMessages, createMemoryWaits, talkPlace } from "./stores.ts";
import type { MessageStore, WaitRow, WaitStore } from "./stores.ts";
import { PRIORITY_INTERRUPT } from "./queue.ts";
import { preview, withMode } from "./lead.ts";
import type {
  AgentMode,
  DriverEvent,
  EngineAgent,
  EngineEvent,
  EngineSession,
  IncomingMessage,
  OpenSession,
  OpenThread,
  Placement,
  PreviewResult,
  QueueItem,
  ReceiveResult,
  SpendRow,
  StoredMessage,
  ToolResult,
  ToolTrace,
  TurnInfo,
  TurnRow,
  Word,
  AccountQuery,
  Effort,
  ModelQuery,
  ResolvedAccount,
  StoppedBy,
} from "./types.ts";
import type { RoutePolicy, RouteMention } from "../../../lib/route.ts";

export interface ToolContext {
  threadId: string;
  turnId: string;
  agentId: string;
  asker: string;
  /** When the turn began (ms): a thing the agent never read in the turn is written on the version it had then. */
  startedAt?: number;
  /** What the people in the chat said since this agent last spoke: a value a person typed themselves is theirs to ask for, however much it looks like a placeholder (lib/probe.ts). */
  said?: string;
  /**
   * What names this call to the server inside the turn (it becomes the call's idempotency key). Made by the engine and kept in the journal, so a call asked again after a restart carries the key it had and the server
   * answers it once; an engine without a journal leaves it out and the tool layer names the call itself.
   */
  callKey?: string;
}
/** A tool call parked at the Gate: the task that decides it, and the Run when the call belongs to one. */
/** Most reads run together in one step. */
export const MAX_PARALLEL = 6;
export interface HeldCall {
  taskId: string;
  runId?: string;
}
export type ToolRunResult = ToolResult & {
  held?: HeldCall;
  /** a question asked of the person: park on its block, no further model call until it is answered */ parkOn?: {
    blockId: string;
  };
};
export type ToolRunner = (
  call: { id: string; name: string; input: unknown },
  ctx: ToolContext,
) => Promise<ToolRunResult>;

import type { HooksPort } from "../tools/hooks.ts";
import { clearTurnCause, noteTurnStart } from "../tools/turn-start.ts";
import { reportWindow } from "../transcript/windows.ts";

const CLI_DRIVERS: ReadonlySet<string> = new Set(["claude_code", "codex", "grok"]);

export interface StopResult {
  /** A turn that was starting (off the queue, not running yet): marked, it ends cancelled as it starts. Its turn id is not known yet; the engine says turn.cancelled when it ends. */
  starting?: number;
  /** Turns that were running and were cancelled. */
  stopped: Array<{ turnId: string; agentId: string }>;
  /** Turns parked on a held tool call that were released. */
  released: Array<{ turnId: string; agentId: string; taskId: string }>;
  /** Queue rows that were waiting and were dropped. */
  dropped: QueueItem[];
}
export interface InterruptResult {
  cancelled: Array<{ turnId: string; agentId: string }>;
  queued: boolean;
  qseqs: number[];
}
export type ResumeOutcome = { approved: boolean; result?: ToolResult };

export interface EngineOptions {
  /** Wakes for the same thing over and over (brake.ts): "on" slows and then stops them; otherwise they are only counted (wake.braked). */
  brake?: "on" | "count";
  /**
   * Run synchronous writes as one transaction. A message and the agents lined up for it are saved together: a stop
   * between the two would leave a message that every later delivery takes for handled, with nobody to answer it.
   * Omitted where the stores have no transactions (in memory): the writes are made one by one.
   */
  atomic?: <T>(fn: () => T) => T;
  /** The one hooks layer (modules/hooks): asked around every turn of every driver (session.start, prompt.submit, helper.start, turn.end, helper.end). A block stops the turn with code hook_blocked. */
  hooks?: HooksPort;
  /**
   * Asked as each turn of a CLI engine starts, before its session is sent anything: the host takes a checkpoint of the agent's work folder (Rewind). Never stops a turn: a throw is ignored. It is expected to
   * return at once (the host waits a moment for a point and lets a slow one finish in the background).
   */
  onTurnStart?: (info: {
    threadId: string;
    turnId: string;
    agentId: string;
    asker: string;
    messageId: string | null;
    /** What the thread is: only a chat a person has with an agent can be gone back to, so only that takes a point. */
    threadKind: string;
  }) => Promise<void>;
  /** 'host:<space>:<boot id>' or 'device:<id>'. A host's holder names its boot, so a lease of an earlier run of the same host is never mistaken for this run's own. */
  holder: string;
  /** 'host:<space>': what every boot of this host has in common. A lease whose holder starts with it and is not this boot's is the leftover of an earlier run, taken over only once it has gone a full heartbeat without a renewal (recover). */
  family?: string;
  openSession: OpenSession;
  /**
   * Which account pays for a turn (engine.account.resolve). Asked before every turn; its answer replaces the engine's own starter/steerer choice for the payer and goes into the
   * session spec. Null means no usable account: no session is opened, the turn fails with `no_account`, and `onNoAccount` raises the Unblock.
   */
  resolveAccount?: (q: AccountQuery) => Promise<ResolvedAccount | null>;
  /**
   * The account that fails a turn is skipped and the next one in the agent's order pays (ordered fallback, then the Space backups). Asked with `unavailable` holding every account that already failed
   * this turn; null means nothing is left and the turn fails as it did. Only before the turn produced anything: a half-written answer is never repeated on another account.
   */
  nextAccount?: (q: AccountQuery) => Promise<ResolvedAccount | null>;
  /**
   * The model the turn asked for is not available on the account (the engine said so, engine.model_unavailable) and nothing was said yet: the host picks the next best model, makes it the chat's pick,
   * says so in one quiet line and answers the account that serves it; the turn runs again at once. Null: nothing else to try, the turn fails as it did. A throw with a `code` ends the turn with that code.
   */
  nextModel?: (q: ModelQuery) => Promise<ResolvedAccount | null>;
  /** No account could be found for a turn: raise the Unblock task for the starter; when it is answered the host calls wake() to run the turn again. */
  onNoAccount?: (info: {
    threadId: string;
    turnId: string;
    agentId: string;
    asker: string;
    routine: boolean;
  }) => Promise<void> | void;
  /**
   * May this agent take a turn now? Asked before the account is resolved. An answer refuses the turn: it ends as failed with that code and nothing is opened or paid for. A paused or deleted agent is refused
   * here. A checker that throws lets the turn through: the check must never be why a turn does not run.
   */
  admit?: (q: {
    threadId: string;
    agentId: string;
    asker: string;
    /** what a wake is for (its `about`): nobody pressed anything just now, so whether the person may still open the chat is asked too. Not for a Routine, which asks before it wakes. */
    wake?: string;
  }) => Promise<{ code: string; message: string } | null>;
  /** The turn id a queue row left running by a dead host goes by (the one its row was recorded under), so what is said about it can be acted on. */
  lostTurn?: (row: QueueItem) => string;
  /** Where the engine says something went wrong that is not a turn's own event (a Stop it could not write down). */
  log?: (msg: string, attrs?: Record<string, unknown>) => void;
  /** A turn ended (completed, failed or cancelled): meter its usage. Not called for a turn parked on a held call until it ends. */
  onTurnEnd?: (turn: Readonly<TurnRow>, account: ResolvedAccount | null) => Promise<void> | void;
  /** A turn ended without waiting while a question it asked is still open: withdraw it, so no card or task is left behind for nobody. */
  onQuestionsLeft?: (turn: Readonly<TurnRow>, blockIds: readonly string[]) => Promise<void> | void;
  /** How many times an agent's conversation in a chat has been erased, read at the moment a turn takes its history (so an erase after it is seen by the session's log). */
  generationOf?: (threadId: string, agentId: string) => number;
  /** The first message of the talk a message belongs to, and the first of the talk after it. No message: the talk of now. No `first`: the chat was never cut there. It must not fail the turn. */
  talkOf?: (q: {
    threadId: string;
    agentId: string;
    messageId?: string;
  }) => Promise<{ first?: string; until?: string }>;
  /** The thread of a job typed on Home, asked before the agent's first real act for it: opened now or before (`thread`), not wanted (`here`: it goes on in the main chat), or the words are gone. */
  ownThread?: (q: { threadId: string; messageId: string; stay?: boolean }) => Promise<{ where: "thread" | "here" | "gone" }>;
  /** A turn reached its ceiling and is parked as paused (engine/loop.ts CHECKPOINT_CODE): raise the one question to the person whose answer lets it go on. Never fails the turn. */
  onCheckpoint?: (turn: Readonly<TurnRow>) => Promise<void> | void;
  /** The engine of a turn reported a limit window of the paying account (percent used and reset time). Keep the latest per account; it must never fail the turn. */
  onLimits?: (
    account: ResolvedAccount,
    limits: { window: "session" | "week"; pct: number; resetsAt?: number },
  ) => Promise<void> | void;
  /** A step of a running turn was timed. Must never fail the turn. */
  onSpeed?: (turn: Readonly<TurnRow>, write: { at: number; tokens: number; ms: number }) => void;
  queue?: QueueStore;
  leases?: LeaseStore;
  messages?: MessageStore;
  waits?: WaitStore;
  /** Ids for messages, turns and traces. The default counts per engine; two hosts on one store need unique ids (pass mintId). */
  newId?: (prefix: string) => string;
  /** Wall clock for rows and lease expiry. */
  now?: () => number;
  /** Monotonic high-resolution clock for the first-token overhead measurement. */
  hr?: () => number;
  policy?: RoutePolicy;
  /** Where a queued item should run (ARCH 6.3). Default: here. */
  place?: (thread: OpenThread, item: QueueItem) => Placement;
  callTool?: ToolRunner;
  /**
   * Says whether a tool is an independent read that can run together with others ("read") or must run on its own, in order ("other": writes, outward acts, anything the Gate can hold, anything that
   * asks the person). Without it every call runs alone, as before. Only used for a session that says parallelTools.
   */
  toolClass?: (name: string) => "read" | "other";
  /**
   * How safe a tool call is to ask again after a restart: a read (harmless), a call that carries an idempotency key (the server answers it once), or unsafe (it may have changed the world). With it, a turn
   * that had called tools when its host died is resumed from its journal instead of ending host_lost; without it every such turn ends host_lost, as before.
   */
  toolSafety?: (name: string) => Safety;
  /** True from the moment the server closes its sessions to stop. A turn whose session ends then without having finished was cut, not answered: it is left for the next start (recover). */
  stopping?: () => boolean;
  /**
   * What other nodes of the work have said to this turn since it last asked (messages between helpers of one job): read after each tool call and handed to the model at the step boundary, like a person's steering.
   * Each is the sender's name and the words. A failure is no news: the turn goes on.
   */
  takeNotes?: (c: {
    threadId: string;
    turnId: string;
    agentId: string;
  }) => Promise<ReadonlyArray<{ from: string; body: string }>>;
  /** A model call of a turn reported what it used (the turn's totals so far are on the row): told as it happens, so a limit on a job can act at the next safe point and not only when the turn is over. */
  onUsage?: (turn: Readonly<TurnRow>) => void;
  /** A turn made a tool call, whether this engine runs the tool or the program behind a subscription does. */
  onStep?: (turn: Readonly<TurnRow>) => void;
  /** Where the tool calls of a turn are written as they happen. Memory by default; the engine module keeps them in SQL. */
  journal?: JournalStore;
  /** Most reads run at the same time. Default 6. */
  maxParallel?: number;
  /** Repeating timer, returns its canceller. Default setInterval (unref'd). */
  schedule?: (fn: () => void, ms: number) => () => void;
  /** Messages included as transcript window in each turn input. */
  historyWindow?: number;
  /** Persisted turn.block coalescing interval for streaming text. */
  blockMs?: number;
  /** A running turn whose session says nothing for this long (and runs no tool) ends as failed with turn_timeout, so a hung provider never leaves a turn running. Default 10 minutes. */
  idleMs?: number;
  /**
   * The audience check at the answer-posting step: what of a finished answer goes into the chat. An answer built on something not everyone in the chat may open goes to the asker privately and
   * the chat gets `body` instead. A check that throws shares nothing.
   */
  screenAnswer?: (q: {
    threadId: string;
    turnId: string;
    agentId: string;
    asker: string;
    reply: string;
  }) => Promise<{ body: string; withheld: boolean }>;
  /** Compares a finished answer with what is really there, before it is saved (finish.ts). */
  checkDone?: CheckDone;
}

/** What a chat gets when the answer could not be checked or sent privately: never the answer itself. */
export const ANSWER_HELD =
  "I could not post my answer here: some of what I used may not be open to everyone in this chat, and I could not send it to you privately. Ask me in your own chat with me.";

/** The events of `src`, but a rejection of `stop` ends the wait even when the source never answers. The source is closed without waiting: a hung one may never return. */
async function* guarded<T>(src: AsyncIterable<T>, stop: Promise<never>): AsyncGenerator<T> {
  const it = src[Symbol.asyncIterator]();
  try {
    for (;;) {
      const r = await Promise.race([it.next(), stop]);
      if (r.done) return;
      yield r.value;
    }
  } finally {
    void Promise.resolve(it.return?.()).catch(() => undefined);
  }
}

/** Provider errors that mean this account cannot serve the turn (agent/src/accounts/fallback.ts holds the same list). */
const KEEP_EVENTS = 20_000;
const KEEP_TURNS = 5_000;
/** How many of the asker's own messages count as what they asked for. */
const SAID_MESSAGES = 10;
const ACCOUNT_FAILURE: ReadonlySet<string> = new Set([
  "provider.auth_failed",
  "auth.expired",
  "provider.rate_limited",
  "provider.overloaded",
]);
/** The vendor is busy (owner ruling, 3 Nov 2026): one more try on the same account before the backup takes the turn. Not a limit. */
const OVERLOADED = "provider.overloaded";
const MODEL_GONE = "engine.model_unavailable";
/** The turn ended because the plan is full: by the provider, or because what is left is a paid key that waits for a yes (modules/engine/switch-on-limit.ts). */
const PLAN_FULL: ReadonlySet<string> = new Set(["provider.rate_limited", "paid_fallback"]);
/** How many models a turn moves through before it gives up. */
const MAX_MODEL_SWITCHES = 4;
const MAX_FALLBACKS = 8;
/** An engine that runs its own commands says nothing while one runs, so silence then is not a hang. This long is: nothing stays open for ever. */
const OWN_STEP_MS = 60 * 60_000;

interface Running {
  turnId: string;
  agentId: string;
  asker: string;
  qseq: number;
  session: EngineSession | null;
  cancelled: boolean;
  lostLease: boolean;
  /** why it was cancelled, said in the chat */ why?: string;
  /** who stopped it, said in the chat */ by?: StoppedBy;
  /** a pause was asked for: the turn stops at its next safe point (after the tool call it is on) and keeps its place */ pausing?: string;
  /** the turn runs on an engine that runs its own tools (a command-line engine) */ cli?: boolean;
  /** a turn that can only talk (a new agent's hello): nothing is read into it, so what is said meanwhile gets a turn that has its tools */ talkOnly?: boolean;
  /** the turn is for these words typed on Home and has only talked and read so far (home-turn.ts): nothing else is read into it */ home?: { messageId: string };
  /** the question where the job belongs, while it is out: calls made side by side wait for the one answer */ asking?: Promise<string | null>;
}
/** What stops work only for a while: it stays in the queue and goes on by itself. */
const WAITED_FOR: ReadonlySet<string> = new Set([...PLAN_FULL, GOAL_BUDGET, GOAL_BUDGET_BUSY, AI_PAUSED]);
/** Of these, what a person lifts: there is no time to tell, and the chat hears of it once. */
const LIFTED: ReadonlySet<string> = new Set([GOAL_BUDGET, AI_PAUSED]);
/** Why a turn ends that nobody pressed: the engine's own doing, said as the system. */
const SYSTEM_WHY: ReadonlySet<string> = new Set([
  "lease",
  "closing",
  "limit",
  "update",
  "left",
  "moved",
  "paused",
  "stuck",
  OWN_THREAD,
]);
/** What an agent hears whose request is on a card another turn waits on already. It says nothing of which chat or who. */
const ASKED_ELSEWHERE: ToolRunResult = {
  ok: false,
  content: {
    code: ASKED_ELSEWHERE_CODE,
    message:
      "Nothing was done yet. A person is asked for exactly this already, from an earlier request here or in another conversation, and that is not settled yet. Do not say it is done. Tell the person it waits for that answer, and ask again here once it is given.",
  },
};
/** Agent-to-agent hand-offs that may follow one person's message, and how many times one pair may pass it between them. */
const MENTION_HOPS = 3;
const MAX_PAIR_PASSES = 2;
interface Starting {
  agentId: string;
  qseq: number;
  /** the person whose message this turn answers */
  from?: string;
  stop?: string;
  by?: StoppedBy;
}
interface ThreadState {
  thread: OpenThread;
  messages: StoredMessage[];
  /** The turns that run now, one per agent (ARCH 6.2, changed 14 Nov 2026: at most one turn per agent per thread; agents asked together run together). */
  running: Map<string, Running>;
  worker: Promise<void> | null;
  active: boolean;
  /** While a "stop and send" is dispatched: it cancels only the turns this person asked for (a guest's). Unset: every turn. */
  reach?: string;
  /** The same, for an agent with no person behind it: only this agent's own turn. */
  reachAgent?: string;
  /** While a waiting message is sent now: the agents it still waits for. It goes to them, and only their turns are cut. */
  waitsFor?: ReadonlySet<string>;
  /** Turns taken off the queue that are not running yet (admit and the account are being read), one per agent. A Stop pressed now marks that agent's (`stop`), answers at once, and the turn ends
   *  cancelled the moment it starts, instead of the Stop missing it. The mark belongs to this one turn: the next turn has a starting of its own. */
  starting: Map<string, Starting>;
  /** Every turn launched by the worker and not ended yet. */
  inflight: Set<Promise<void>>;
  /** The agents with a launched turn that has not fully returned (its end work, hooks, metering and reply post included): one turn per agent means this, not only `running`. */
  launched: Set<string>;
  /** Wakes the worker when something new can start (a message for an agent that is free) while it waits for turns to end. */
  nudge: (() => void) | null;
  /** Rewind: ranges of the chat's messages the agents no longer read (afterSeq < threadSeq <= upToSeq). The chat still shows them; only what an agent reads as history skips them. */
  hidden?: Array<{ afterSeq: number; upToSeq: number }>;
}

/**
 * What the next turn of an agent is told after a turn of its was stopped (lead, 12 Nov 2026: after Stop the next message made the agent redo the stopped job). The chat keeps the person's ask and
 * the next turn reads it again, merged with the new one, and an engine that resumes its own session still holds the interrupted call: without this the model finished the stopped work first.
 */
/** The stopped turn's own entry in the history the next turn reads. */
export const STOPPED_MARK = "(Stopped by the person before it finished.)";

/** What an agent asked together with others is told: a headline first (the round table reads it; agreement is claimed only when the headlines are the same). */
export const ROUND_NOTE =
  'You were asked together with other agents, and each of you answers alone. Start your answer with one line, "Answer: " and the answer in a few words, then one or two sentences of why.';

export function stopNote(why: string, ask: string): string {
  const how =
    why === "interrupt"
      ? "sent a new message instead"
      : why === "limit"
        ? "reached a spending limit"
        : why === "left"
          ? "removed you"
          : why === "moved"
            ? "moved the task"
            : "pressed Stop";
  // the stuck rule stopped it: no person did
  if (why === "stuck")
    return `Your previous turn${ask.trim() === "" ? "" : ` ("${ask.trim().length > 200 ? `${ask.trim().slice(0, 200)}...` : ask.trim()}")`} was stopped because you made the same step four times in a row. That turn is closed. Do not repeat that step; if you go on, try something different, or say what is in the way. Answer only the newest message.`;
  const what =
    ask.trim() === "" ? "" : ` ("${ask.trim().length > 200 ? `${ask.trim().slice(0, 200)}...` : ask.trim()}")`;
  return `Your previous turn${what} was stopped: the person ${how}. That turn is closed and anything it started did not finish. Do not redo or continue it unless they ask again. Answer only the newest message.`;
}

const defaultSchedule = (fn: () => void, ms: number): (() => void) => {
  const h = setInterval(fn, ms);
  if (typeof h === "object" && "unref" in h) h.unref();
  return () => clearInterval(h);
};

export interface TurnEngine {
  openThread(thread: OpenThread): void;
  /** Persist, route and queue a message. `interrupt` = "stop and send": cancel the running turn now and run this first. */
  receive(msg: IncomingMessage, opts?: { interrupt?: boolean }): ReceiveResult;
  /** Wake the agents for a message that was kept with `hold`: it is routed now as it would have been when it arrived. Null when it is not held (or already woken). */
  wakeHeld(threadId: string, messageId: string): ReceiveResult | null;
  /** Asked before an agent acts here (tools/home-gate.ts): null lets it go, text is why it is not done. */
  beforeAct(threadId: string, agentId: string): Promise<string | null>;
  /** A background wait fired for an agent: queue a wake for the person it names. */
  /** `routine`: the turn is a routine's (its reply is labelled "on a routine <person> set"); `from`: the person it runs for, always named by whoever wakes the agent: their access, their account. Empty when there is none, and then it does not run (no_asker). */
  /** `answers` is the task of a held call this wake continues: the turn it starts carries the cause of the turn that held the call (the same as resume()). */
  /** `after`: the rows this wake goes on with, whose word it then carries. `word`: whose word it is when it goes on with none (a routine, a goal, a wait). Neither: nobody's. */
  /** `about` names the one thing this wake is for (a task's step, a check-in, a run): the same thing again is a repeat, something new is not. */
  wake(
    threadId: string,
    agentId: string,
    o: { about: string; from: string; routine?: boolean; answers?: string; ownClock?: boolean; after?: readonly number[] | undefined; word?: Word | undefined },
  ): number;
  /**
   * Stop button: cancel the running turn. `agentId` limits it to one agent (its running turn, its queued rows, its parked turns).
   * `clearQueue` stops everything in the thread: running, queued and parked (stop all).
   */
  stop(
    threadId: string,
    opts?: {
      /** who pressed it, said in the chat on the stopped turn */ by?: StoppedBy;
      agentId?: string;
      clearQueue?: boolean;
      /** with `agentId`: messages waiting for that agent stay queued, and it reads them next */ keepQueued?: boolean;
      /** why, in a word the chat turns into a sentence: stop (a person pressed Stop), limit, left, moved */ reason?: string;
      /** reach only the turns this person asked for (running, starting, queued and parked): a guest's Stop */
      askedBy?: string;
    },
  ): Promise<StopResult>;
  /** Take a message that is waiting in the queue out of it (it stays in the chat; the agent will not answer it). Returns how many queued rows were cancelled: 0 when it is not waiting, as when its turn has started. */
  dropQueued(threadId: string, messageId: string): number;
  /** Was this message taken out of the queue before any turn read it? Then asking to take it out again has what it wanted. */
  droppedUnread(threadId: string, messageId: string): boolean;
  /**
   * Stop one turn by its queue row (a routine's Run stopped by its owner): queued, the row is cancelled; starting or running, it is stopped and its row marked stopping before this answers.
   * Answers what it found, or null when that row is not waiting or running here.
   */
  stopTurn(
    threadId: string,
    qseq: number,
    reason?: string,
    by?: StoppedBy,
  ): Promise<"queued" | "starting" | "running" | null>;
  /** "Stop and send" for a message that is already stored: cancel the running turn and queue the responders first. One that waits in the queue cuts only the agents it waits for. Without a message it only cancels. */
  interrupt(
    threadId: string,
    messageId?: string,
    by?: StoppedBy,
    askedBy?: string,
    onlyAgent?: string,
  ): Promise<InterruptResult>;
  /** The agents that read this waiting message in the turn they are on, as soon as their call answers. An agent that is not named reads it in a turn of its own. */
  readsNext(threadId: string, messageId: string): string[];
  /** A held tool call was answered (approved or denied): queue the wake that continues the parked turn. Null when the task is unknown or already answered. A turn whose own AI key was held waits on its task the same way: approved runs it again. */
  resume(taskId: string, outcome: ResumeOutcome): number | null;
  /** Is a turn parked on this Gate task because its own AI key use was held? */
  parkedOn(taskId: string): boolean;
  /** A question the turn parked on was answered or withdrawn: the wait is over. The answer itself wakes the agent as a message (chat tellAgent), so nothing is queued here. False when no turn waits on it. */
  release(blockId: string): boolean;
  /** Stop a turn that is parked on a held call and take its card back. False when this turn waits on nothing. */
  stopParked(threadId: string, turnId: string, reason: string): boolean;
  /** Turns parked on a held tool call in this thread. */
  /** How many wake causes wait for their turn to start (a test hook: a dropped wake leaves none). */
  pendingWakeCauses(): number;
  waiting(threadId: string): Array<{ turnId: string; agentId: string; taskId: string }>;
  setMode(threadId: string, agentId: string, mode: AgentMode): void;
  /** An agent joined a thread that is already open here (a task's reviewer, an agent added to a chat): it can be woken and mentioned from now on. Nothing changes when it is in already. */
  engage(threadId: string, agent: EngineAgent): void;
  /** Rewind: from the next turn the agents read no message after `afterSeq` up to `upToSeq`. Kept ranges are the host's to reload when a thread is opened again. */
  hide(threadId: string, afterSeq: number, upToSeq: number): void;
  /** Undo a rewind: the agents read that range again. */
  unhide(threadId: string, afterSeq: number, upToSeq: number): void;
  /** Who a wake on this thread runs for (and whose account pays) when the thread was opened for someone else: a task thread is worked for the person who asked for the task. */
  setStarter(threadId: string, starter: string): void;
  /** Change the model, effort, engine or paying account an agent runs on in this thread, from its next turn. */
  /** A model, effort or account of null is taken out: the agent has none of its own here. */
  setAgent(threadId: string, agentId: string, patch: { model?: string | null; accountRef?: string | null; effort?: Effort | null }): void;
  /** Replace how and when an agent answers in this thread (Listening, When, topics, hours, style): a field left out is cleared. Used before a message is routed, so a change made in the chat is the engine's from the next message. */
  setSettings(
    threadId: string,
    agentId: string,
    s: Pick<EngineAgent, "quiet" | "when" | "topics" | "hoursFrom" | "hoursTo" | "style">,
  ): void;
  agents(threadId: string): EngineAgent[];
  /** The composer line "Intake will reply". */
  preview(
    threadId: string,
    draft: { author: IncomingMessage["author"]; mentions?: readonly RouteMention[]; depth?: number },
  ): PreviewResult;
  /**
   * After a crash or lease expiry: take the thread over. A turn that had called no tool runs again. One that had may have sent, paid or changed something, so it is never replayed: it ends as host_lost and
   * a person decides (hole 12).
   */
  recover(threadId: string): boolean;
  /**
   * Ask the turn an agent is working on to pause: it finishes the call it is on, then stops at that safe point with everything it did kept (the journal), and its queue row waits as paused. Not a Stop: nothing is
   * lost and it can go on. Returns the turns asked. A turn that is not working, or whose engine runs its own tools (see cliRunning), is not counted.
   */
  pause(threadId: string, o: { agentId?: string; reason: string }): number;
  /** Go on with turns that were paused: each is started again as a turn of its own, told what it had done. A turn whose journal is gone (kept a day) cannot go on and is ended host_lost. */
  resumePaused(threadId: string, o?: { agentId?: string; qseq?: number }): { resumed: number; lost: number };
  /** The turns waiting paused in a thread. */
  /** A person pressed Carry on after the brake stopped a wake: the agent is woken once more and the count starts over. Null when there is nothing to carry on. */
  carryOn(threadId: string, qseq: number): number | null;
  paused(threadId: string): QueueItem[];
  /**
   * End the turn of an agent on an engine that runs its own tools, as a pause: the session is cancelled and the queue row waits as paused, so raising the limit (resumePaused) starts it again as a turn of its own.
   * Used when a limit has held its calls and the model goes on asking: each refused call is a model step that spends. Returns the turns ended.
   */
  pauseCli(threadId: string, o: { agentId: string; reason: string }): number;
  /** The agents whose turn runs now on an engine that runs its own tools: such a turn cannot be paused between calls, so a limit holds its next call at the hook (modules/engine/spend-hold.ts). */
  cliRunning(threadId: string, o?: { agentId?: string }): string[];
  /** Work that waits for an account limit may be tried now (an account was added, a person asks): how many rows. */
  releaseHeld(threadId: string, who?: { agentId?: string; from?: string }): number;
  /** Run what is queued in a thread that is open here (a retry queued by a capability). */
  kick(threadId: string): void;
  /** A person pressed Try again: work held because the same failure repeated may run. What waits for a Vault, a sign-in or an approval keeps waiting. */
  personTries(threadId: string, agentId: string): void;
  idle(threadId: string): Promise<void>;
  events(threadId?: string): EngineEvent[];
  subscribe(fn: (e: EngineEvent) => void): () => void;
  /** Turns parked because the person's Vault is locked on this computer: one per chat and agent, however many messages came since. A parked turn is not running. */
  parkedLocked(): Array<{ threadId: string; agentId: string; asker: string; messageId: string | null }>;
  /** The Vault is open: run the one waiting turn of each chat parked for this person (everyone's when no one is named). Returns how many were resumed. */
  resumeLocked(asker?: string, code?: string): number;
  turns(threadId?: string): TurnRow[];
  spend(): SpendRow[];
  messages(threadId: string): StoredMessage[];
  queue(threadId: string): QueueItem[];
  /** A chat message was deleted, purged or edited: the open chat's own copy forgets it (with `body`, reads as the edited words), so no later turn reads the old ones from memory. */
  forgetMessage(threadId: string, messageId: string, body?: string): void;
  /** The open chat reads its messages again from the store (a fold moved some into it, or out of it). A chat that is not open is nothing. */
  reloadMessages(threadId: string): void;
}

/** A question was answered. The answer itself is a message, and that is the one wake, so the wait ends without a wake of its own. */
export const ANSWERED = { approved: true, result: { ok: true, content: { answered: true } } };
export const NO_WAKE = -1;

export function createTurnEngine(opts: EngineOptions): TurnEngine {
  const queue = opts.queue ?? createMemoryQueue();
  // the tool calls of each turn as they happen, and the plan of a turn a dead host left that is to be resumed, by queue row (journal.ts)
  const toolLog = opts.journal ?? createMemoryJournal();
  // the turns that were told of an earlier request a stop ended, and the list that goes when the turn is finished
  const toldOf = new Map<string, string>();
  /** A turn ends host_lost: what it did is kept for this agent's next answer in the chat, before the turn is let go. */
  const keepUntold = (row: QueueItem, lostId: string): void => {
    for (const e of untoldOf(toolLog.list(lostId), untoldKey(row.threadId, row.agentId))) toolLog.put(e);
  };
  const resumes = new Map<string, ResumePlan & { turnId: string; paused?: string }>();
  const keySeq = new Map<string, number>();
  const noted = new Map<string, Array<{ from: string; body: string }>>();
  let noteSeq = 0;
  const rowKey = (threadId: string, qseq: number): string => `${threadId}:${qseq}`;
  const leases = opts.leases ?? createMemoryLeases();
  /** What recover() last saw of an earlier boot's lease on a thread: when it expires and since when it has not moved. */
  const unmoved = new Map<string, { holder: string; expiresAt: number; since: number }>();
  const messages = opts.messages ?? createMemoryMessages();
  const waits = opts.waits ?? createMemoryWaits();
  const now = opts.now ?? Date.now;
  const hr = opts.hr ?? ((): number => performance.now());
  const schedule = opts.schedule ?? defaultSchedule;
  const historyWindow = opts.historyWindow ?? 50;
  const blockMs = opts.blockMs ?? 250;
  const idleMs = opts.idleMs ?? 600_000;
  const mine: Placement = opts.holder.startsWith("device:") ? "device" : "host";

  const threads = new Map<string, ThreadState>();
  const journal: EngineEvent[] = [];
  const listeners = new Set<(e: EngineEvent) => void>();
  const turnRows: TurnRow[] = [];
  const spendRows: SpendRow[] = [];
  /** `${thread}|${agent}` -> the turn that waits for the person's Vault; later messages for that agent fold into it instead of starting a turn that fails the same way. */
  const lockedPark = new Map<
    string,
    {
      threadId: string;
      agentId: string;
      asker: string;
      messageId: string | null;
      from: string;
      since: number;
      code: string;
      /** the row of the turn that waits: what was to be read with it goes along when it is tried again */ qseq: number;
      /** the Gate task a held key use waits on (code engine.key_held): its answer wakes this turn */ taskId?: string;
      /** what the failure said, so a routine folded into the wait ends with the same words */ message?: string;
      /** parked for repeating, not for a lock: a person's own message or Try again gets through at once */ repeat: boolean;
    }
  >();
  /** Failures in a row of one reason, per chat and agent: three of the same ones park the turn instead of trying each message again. */
  const failStreak = new Map<string, { code: string; n: number }>();
  const STREAK_PARK = 3;
  /** Failures that need the person to act (the Vault is locked, a sign-in is missing): the turn waits once instead of failing again for every message. */
  const PARK_CODES: ReadonlySet<string> = new Set([
    "engine.vault_locked",
    "engine.signin_missing",
    "engine.signin_unopenable",
    // the turn's own AI key is held for a person's approval: it waits for the answer (resume) instead of failing again for every message
    "engine.key_held",
  ]);
  /** The message the work of a queue row began with: its own, or the one it was itself handed when it went on with earlier work. */
  const beganWith = (threadId: string, row: (r: QueueItem) => boolean): string | undefined => {
    const r = queue.list(threadId).find(row);
    return r?.ask ?? r?.messageId ?? undefined;
  };
  /** The row of a turn, for the work that goes on with it. */
  const rowsOf = (threadId: string, turnId: string): number[] => queue.list(threadId).filter((r) => r.turnId === turnId).map((r) => r.qseq);
  /** A parked turn goes on: the message it was answering is queued again (or a wake when it had none). Null when its thread is not open here. */
  const unpark = (x: {
    threadId: string;
    agentId: string;
    messageId: string | null;
    from: string;
    qseq: number;
  }): number | null => {
    const st = threads.get(x.threadId);
    if (!st) return null;
    const item = together(() => {
      const again = enqueue(st, {
        kind: x.messageId ? "message" : "wake",
        agentId: x.agentId,
        from: x.from,
        messageId: x.messageId,
        priority: 0,
        routine: false,
        ask: beganWith(x.threadId, (r) => r.qseq === x.qseq),
        after: [x.qseq],
      });
      queue.relink(x.threadId, x.qseq, again.qseq);
      return again;
    });
    kick(st);
    return item.qseq;
  };
  /** What one wake reads at most; the rest gets the next one. */
  const MAX_TOGETHER = 50;
  const MAX_TOGETHER_CHARS = 20_000;
  const PARK_MAX_MS = 10 * 60_000; // a host that cannot see the unlock still tries again on the next message after this
  const enqueuedHr = new Map<string, number>(); // `${thread}:${qseq}` -> hr() at enqueue
  let counter = 0;
  const nextId = opts.newId ?? ((p: string): string => `${p}_${++counter}`);

  // what is kept here is for reads of recent turns; a server that runs for months must not hold every event it ever saw
  const emit = (e: EngineEvent): void => {
    // a turn that ended for good has no more use for its calls; one a dead host left (host_lost) keeps them until its resume has read them
    if (
      (e.type === "turn.completed" ||
        (e.type === "turn.cancelled" && e.reason !== "paused" && e.reason !== "closing") ||
        (e.type === "turn.failed" && e.waits === undefined && e.code !== "host_lost" && e.code !== "host_resumed")) &&
      "turnId" in e
    )
      try {
        toolLog.drop(e.turnId);
        toolLog.drop(didKey(e.turnId));
        noted.delete(e.turnId);
      } catch {
        /* the journal never fails an event */
      }
    if ((e.type === "turn.completed" || e.type === "turn.cancelled" || e.type === "turn.failed") && toldOf.has(e.turnId)) {
      const list = toldOf.get(e.turnId)!;
      toldOf.delete(e.turnId);
      // an answer that was not finished leaves the list for the next one
      if (e.type === "turn.completed")
        try {
          toolLog.drop(list);
        } catch (err) {
          opts.log?.("what an agent was told of a cut request could not be let go, so it is told once more", { turnId: e.turnId, error: err instanceof Error ? err.message : String(err) });
        }
    }
    journal.push(e);
    if (journal.length > KEEP_EVENTS) journal.splice(0, journal.length - KEEP_EVENTS);
    for (const l of listeners) l(e);
  };
  const need = (id: string): ThreadState => {
    const st = threads.get(id);
    if (!st) throw new RangeError(`unknown thread ${id}`);
    return st;
  };

  /** A message by id: the window in memory first, then the store (a trigger older than the window, or one another host wrote). */
  const findMessage = (st: ThreadState, id: string | null): StoredMessage | null => {
    if (id === null) return null;
    return st.messages.find((m) => m.id === id) ?? messages.get(id);
  };

  /** Taken out of what the agent reads (a rewind). */
  const isHidden = (st: ThreadState, m: StoredMessage): boolean =>
    (st.hidden ?? []).some((h) => m.threadSeq > h.afterSeq && m.threadSeq <= h.upToSeq);

  function store(st: ThreadState, m: IncomingMessage): StoredMessage {
    const msg = messages.append({
      id: nextId("m"),
      threadId: st.thread.id,
      author: m.author,
      mentions: [...(m.mentions ?? [])],
      depth: m.depth ?? 0,
      body: m.body ?? "",
      ...(m.began ? { talkSeq: m.began.seq } : {}),
    });
    st.messages.push(msg);
    emit({
      type: "message.received",
      threadId: msg.threadId,
      messageId: msg.id,
      threadSeq: msg.threadSeq,
      authorId: msg.author.id,
    });
    return msg;
  }

  function enqueue(
    st: ThreadState,
    row: {
      kind: QueueItem["kind"];
      agentId: string;
      from: string;
      messageId: string | null;
      priority: number;
      routine: boolean;
      ownClock?: boolean;
      about?: string;
      ask?: string | undefined;
      after?: readonly number[] | undefined;
      word?: Word | undefined;
    },
  ): QueueItem {
    const mine = st.running.get(row.agentId);
    const about = row.about ?? (row.messageId === null ? undefined : aboutAgain(queue.list(st.thread.id), row.messageId, row.agentId));
    const steer = row.kind === "message" && mine !== undefined && mine.asker === row.from && !mine.talkOnly && !mine.home && !isHome(about);
    const item = queue.enqueue({
      threadId: st.thread.id,
      kind: row.kind,
      messageId: row.messageId,
      agentId: row.agentId,
      from: row.from,
      priority: row.priority,
      enqueuedAt: now(),
      routine: row.routine,
      steer,
      ...(row.ownClock ? { ownClock: true } : {}),
      ...(about ? { about } : {}),
      ...(row.ask ? { ask: row.ask } : {}),
      ...(row.after ? { after: row.after } : {}),
      ...(row.word ? { word: row.word } : {}),
    });
    enqueuedHr.set(`${item.threadId}:${item.qseq}`, hr());
    emit({
      type: "turn.queued",
      threadId: item.threadId,
      qseq: item.qseq,
      agentId: item.agentId,
      kind: item.kind,
      priority: item.priority,
      routine: item.routine,
      steer: item.steer,
    });
    return item;
  }

  /** What a held message needs to be routed later (who it replies to, whose job it is, who pays). */
  /** The cause of a wake that continues a held call whose wait was not recorded, by `${threadId}|${qseq}`; read once when the turn starts. */
  const pendingCause = new Map<string, string>();
  /** An entry lives only while its queue row can still start: a wake that was dropped (Stop, a closed thread, a lost lease) or already ran leaves none after the next sweep. */
  const sweepPendingCause = (threadId: string): void => {
    const live = new Set(
      queue
        .list(threadId)
        .filter((r) => r.state === "queued" || r.state === "paused" || r.state === "running")
        .map((r) => `${threadId}|${r.qseq}`),
    );
    for (const k of pendingCause.keys()) if (k.startsWith(`${threadId}|`) && !live.has(k)) pendingCause.delete(k);
  };
  const heldArgs = new Map<
    string,
    {
      replyToPerson?: string | undefined;
      job?: string | undefined;
      asker?: string | undefined;
      poke?: { agentId: string; by: string } | undefined;
      minutes?: number | undefined;
      about?: string | undefined;
      began?: string | undefined;
    }
  >();

  /** `also` is saved in the same step as the message: both are there after a crash, or neither is. */
  function ingest(st: ThreadState, m: IncomingMessage, interrupt: boolean, also?: () => void): ReceiveResult {
    if (m.people) st.thread.people = [...m.people];
    if (m.hold === true) {
      const kept = store(st, m);
      heldArgs.set(kept.id, {
        replyToPerson: m.replyToPerson,
        job: m.job,
        asker: m.asker,
        poke: m.poke,
        minutes: m.minutes,
        about: m.about,
        began: m.began?.id,
      });
      return { responders: [], reason: "no_lead", qseqs: [], messageId: kept.id };
    }
    return lineUp(st, () => {
      also?.();
      return dispatch(st, store(st, m), interrupt, m.replyToPerson, m.job, m.asker, m.poke, m.minutes, m.about, m.began?.id);
    });
  }

  /** Synchronous writes that are all there after a crash, or none of them. */
  function together<T>(fn: () => T): T {
    return opts.atomic ? opts.atomic(fn) : fn();
  }

  /**
   * Save what `write` lines up in one go, and start the work only when it is saved. When it could not be saved the
   * chat's own copy forgets the message too, so a later delivery starts afresh.
   */
  function lineUp(st: ThreadState, write: () => ReceiveResult): ReceiveResult {
    const had = st.messages.length;
    let r: ReceiveResult;
    try {
      r = together(write);
    } catch (e) {
      if (opts.atomic) st.messages.length = had;
      throw e;
    }
    if (r.qseqs.length > 0) kick(st);
    return r;
  }

  /** An account limit stopped this row before, and its time has not come. */
  const notDue = (r: QueueItem): boolean => r.heldUntil !== undefined && r.heldUntil > now();
  /** This row goes on from an earlier try that had begun to act, so it runs as a turn of its own and is told what is done. */
  /** A wake that never carries an answer which is used up when it starts, so it can begin again. */
  const carriesNoAnswer = (r: QueueItem): boolean => r.routine === true || r.about?.startsWith("goon:") === true;
  /** The full account a row left in the middle of its work: it never goes straight on with the same one. */
  const leftFull = new Map<string, string>();
  const goesOn = (r: QueueItem): boolean => r.heldUntil !== undefined && r.touched === true;

  function releaseRows(threadId: string, who: { agentIds?: readonly string[]; from?: string }): number {
    const rows = queue
      .list(threadId)
      .filter(
        (r) =>
          r.state === "queued" &&
          notDue(r) &&
          (who.agentIds === undefined || who.agentIds.includes(r.agentId)) &&
          (who.from === undefined || r.from === who.from),
      );
    for (const r of rows) queue.hold(threadId, r.qseq, now());
    return rows.length;
  }

  /** The queue rows that are a poke: their turn reads the last 12 messages and no more. */
  const pokeRows = new Set<string>();
  const POKE_WINDOW = 12;

  /** The row whose answer is being taken in now: an agent it names goes on with that work. */
  let answering: number | undefined;
  function dispatch(
    st: ThreadState,
    msg: StoredMessage,
    interrupt: boolean,
    replyToPerson?: string,
    job?: string,
    asker?: string,
    poke?: { agentId: string; by: string },
    minutes?: number,
    about?: string,
    began?: string,
  ): ReceiveResult {
    const r = route(
      {
        agents: st.thread.agents,
        kind: st.thread.kind,
        ...(st.thread.personal ? { personal: true } : {}),
        ...(st.thread.people ? { people: st.thread.people } : {}),
      },
      {
        author: msg.author,
        mentions: msg.mentions,
        depth: msg.depth,
        replyToPerson,
        job: job !== undefined,
        // chat gives a person's own message 0: a higher count marks a line an automation posted for an agent
        forAgent: msg.author.kind === "person" && (msg.depth ?? 0) > 0,
        text: msg.body,
        ...(poke ? { poke: poke.agentId } : {}),
        ...(minutes === undefined ? {} : { minutes }),
      },
      opts.policy,
    );
    let responders = r.responders;
    // a host that came up mid-round (restart, take-over) has no memory of who was asked together: it is read again from the chat, so a turn that runs again after a restart wakes nobody
    if (msg.author.kind === "agent" && !askedAll.has(st.thread.id) && !calledOne.has(st.thread.id)) rebuildAsked(st, msg);
    // While two or more agents work for this person, a message of theirs that tags nobody steers every one of them (each reads it at its next step); a message that tags an agent goes to that agent.
    if (msg.author.kind === "person" && !interrupt && job === undefined && st.running.size > 1) {
      const tagged = msg.mentions.some((x) => x.kind === "agent");
      const working = [...st.running.values()].filter((x) => !x.cancelled && x.asker === msg.author.id);
      if (!tagged && working.length > 1) responders = working.map((x) => x.agentId);
    }
    // a message that only steers turns already working for the person is no new round: who may answer whom stays as the round that is running set it
    const steering =
      msg.author.kind === "person" &&
      !interrupt &&
      job === undefined &&
      !isHome(about) &&
      responders.length > 0 &&
      responders.every((a) => {
        const x = st.running.get(a);
        return x !== undefined && !x.cancelled && !x.talkOnly && !x.home && x.asker === msg.author.id;
      });
    // a round where a person spoke to all the agents, or tagged more than one: each answers alone, and no answer sets off another agent (the lead posts no summary) unless it @mentions one or the person asks again
    if (steering || st.waitsFor) {
      /* the round that is running, or that this waiting message set when it came, keeps its own rule */
    } else if (msg.author.kind === "person") {
      if (r.reason === "all" || (r.reason === "mention" && responders.length > 1))
        askedAll.set(st.thread.id, new Set(responders));
      else askedAll.delete(st.thread.id);
      // one agent called by name: the answer is that agent's, the lead does not add its own (ticket 492)
      // Calls in a row add up, so an agent still writing when the next one is called stays covered.
      if (r.reason === "mention" && responders.length === 1) calledByName(st.thread.id, responders[0]!);
      else calledOne.delete(st.thread.id);
    } else if (calledOne.get(st.thread.id)?.has(msg.author.id) && job === undefined && r.reason !== "mention") {
      responders = [];
    } else if (askedAll.get(st.thread.id)?.has(msg.author.id) && r.reason !== "mention") {
      askedAll.get(st.thread.id)!.delete(msg.author.id);
      responders = [];
    }
    // An agent's @mention is a hand-off: at most MENTION_HOPS of them follow one person's message, and the same two agents never pass it back and forth more than twice (owner ruling 4 Nov 2026).
    let chain: { from: string; to: string[] } | undefined;
    // The first line of a helper's own chat is a brief: the lead started the helper on purpose (helperStart already counted it against the chat's one budget of agent turns), so it is no hand-off to be cut by this limit.
    // Cut here, a coder started late in a long chat never ran its first turn, and its job ended lost.
    const brief = st.thread.kind === "helper" && !st.messages.some((x) => x.id !== msg.id);
    if (msg.author.kind === "agent" && job === undefined && r.reason === "mention" && responders.length > 0 && !brief) {
      if ((msg.depth ?? 0) > MENTION_HOPS) {
        responders = [];
        emit({
          type: "turn.waiting",
          threadId: st.thread.id,
          reason: "hop_limit",
          messageId: msg.id,
          depth: msg.depth ?? 0,
        });
      } else {
        const since = st.messages.slice();
        let k = since.length - 1;
        while (k >= 0 && since[k]!.author.kind !== "person") k--;
        const run = since.slice(k + 1);
        const bounces = (a: string, b: string): number =>
          run.filter(
            (x) =>
              x.author.kind === "agent" &&
              ((x.author.id === a && x.mentions.some((y) => y.kind === "agent" && y.id === b)) ||
                (x.author.id === b && x.mentions.some((y) => y.kind === "agent" && y.id === a))),
          ).length;
        responders = responders.filter((to) => bounces(msg.author.id, to) <= MAX_PAIR_PASSES);
        if (responders.length === 0)
          emit({
            type: "turn.waiting",
            threadId: st.thread.id,
            reason: "hop_limit",
            messageId: msg.id,
            depth: msg.depth ?? 0,
          });
        else chain = { from: msg.author.id, to: [...responders] };
      }
    }
    let routine = false;
    // a line a job posted is parked without a word here: chat wrote why, on the line that used up the last round
    if (r.reason === "hop_limit" && msg.author.kind === "agent")
      emit({
        type: "turn.waiting",
        threadId: st.thread.id,
        reason: "hop_limit",
        messageId: msg.id,
        depth: msg.depth ?? 0,
      });
    // Whose act this message is: a person's own, a Job's person, or for an agent's message the person it speaks for. An agent's message with nobody behind it is the agent's alone.
    const from = job ?? (msg.author.kind === "agent" && asker !== undefined && asker !== "" ? asker : msg.author.id);
    const personless = msg.author.kind === "agent" && from === msg.author.id;
    // "Watches this channel": an agent may act unmentioned, but only when nobody is the lead, and the turn is logged as a routine. Never on an agent's post that no person is behind: it would run as nobody.
    if (responders.length === 0 && r.reason === "no_lead" && !personless) {
      responders = st.thread.agents.filter((a) => a.watching === true && a.id !== msg.author.id).map((a) => a.id);
      routine = responders.length > 0;
    }
    if (st.waitsFor) responders = [...st.waitsFor];
    const kind = interrupt ? "interrupt" : "message";
    // the person writes again: what waits for them at a full account is tried with it, not hours later
    if (msg.author.kind === "person") releaseRows(st.thread.id, { agentIds: responders, from });
    // an agent that runs outside Vyre gets the message in its own queue, whoever else answers here
    const outside = new Set(st.thread.agents.filter((a) => a.outside === true).map((a) => a.id));
    for (const agentId of responders)
      if (outside.has(agentId))
        emit({
          type: "agent.outside_asked",
          threadId: st.thread.id,
          messageId: msg.id,
          agentId,
          asker: msg.author.id,
          ...(job !== undefined ? { job } : {}),
          body: msg.body,
        });
    responders = responders.filter((id) => !outside.has(id));
    const qseqs = responders.map(
      (agentId) =>
        enqueue(st, { kind, agentId, from, messageId: msg.id, priority: interrupt ? PRIORITY_INTERRUPT : 0, routine, ...(about && responders.length === 1 ? { about } : {}), ...(answering !== undefined ? { after: [answering] } : {}), ask: began })
          .qseq,
    );
    if (poke) for (const q of qseqs) pokeRows.add(`${st.thread.id}:${q}`);
    // "Stop and send" stops what runs in the chat now, every agent's turn, and runs the new message first. A message that already waited stops only the agents it waits for
    const presser: StoppedBy | undefined =
      msg.author.kind === "person" ? { id: msg.author.id, kind: "person" } : undefined;
    if (interrupt)
      for (const run of [...st.running.values()])
        if (
          (st.reach === undefined || run.asker === st.reach) &&
          (st.reachAgent === undefined || run.agentId === st.reachAgent) &&
          (st.waitsFor === undefined || st.waitsFor.has(run.agentId))
        )
          void cancelRunning(st, run, "interrupt", presser);
    return { responders, reason: r.reason, qseqs, messageId: msg.id, ...(chain && qseqs.length > 0 ? { chain } : {}) };
  }

  /** Per chat, the agents still answering a message a person sent to all of them. */
  const askedAll = new Map<string, Set<string>>();
  /** Per chat, the agents a person called one at a time since their last other message: what one says wakes nobody unless it @mentions them. */
  const calledOne = new Map<string, Set<string>>();
  const calledByName = (threadId: string, agentId: string): void => {
    calledOne.set(threadId, (calledOne.get(threadId) ?? new Set()).add(agentId));
  };

  /** Rebuild askedAll for a chat from its messages: the newest person's message, routed again, and the agents that have not answered it yet (the one that is answering now still counts). */
  function rebuildAsked(st: ThreadState, now: StoredMessage): void {
    let k = st.messages.length - 1;
    while (k >= 0 && !(st.messages[k]!.author.kind === "person" && st.messages[k]!.threadSeq < now.threadSeq)) k--;
    if (k < 0) return;
    const pm = st.messages[k]!;
    const r = route(
      {
        agents: st.thread.agents,
        kind: st.thread.kind,
        ...(st.thread.personal ? { personal: true } : {}),
        ...(st.thread.people ? { people: st.thread.people } : {}),
      },
      { author: pm.author, mentions: pm.mentions, depth: pm.depth, text: pm.body },
      opts.policy,
    );
    if (r.reason === "mention" && r.responders.length === 1) calledByName(st.thread.id, r.responders[0]!);
    if (!(r.reason === "all" || (r.reason === "mention" && r.responders.length > 1))) return;
    const answered = new Set(
      st.messages
        .slice(k + 1)
        .filter((m) => m.author.kind === "agent" && m.id !== now.id)
        .map((m) => m.author.id),
    );
    askedAll.set(st.thread.id, new Set(r.responders.filter((a) => !answered.has(a))));
  }

  /** Questions answered before their turn had parked on them: it parks and ends in the same step. */
  const answeredEarly = new Set<string>();
  const KEEP_EARLY = 200;

  /** What a parked turn waited for came: it is over, with the usage it had. Its record, and with it the agent's Working sign, closes on this. */
  function endParked(turnId: string): void {
    const was = turnRows.find((t) => t.id === turnId);
    if (!was || was.state !== "waiting") return;
    was.state = "completed";
    was.endedAt = now();
    invalidateReads(was.id); // a wake may rebuild the model's view: nothing read before the hold is pointed at
    emit({ type: "turn.resumed", threadId: was.threadId, turnId: was.id, agentId: was.agentId });
  }

  /** A turn parked on a held call is over: its wait goes, and everyone who follows the turn hears that it was stopped (its record, its routine run, and with takeCard the card it waited on). */
  function letGo(st: ThreadState, w: WaitRow, reason: string, by: StoppedBy | undefined, takeCard: boolean): void {
    waits.remove(w.taskId);
    const row = turnRows.find((t) => t.id === w.turnId);
    if (row && row.state === "waiting") {
      row.state = "cancelled";
      row.endedAt = now();
    }
    emit({
      type: "turn.cancelled",
      threadId: st.thread.id,
      turnId: w.turnId,
      agentId: w.agentId,
      reason,
      ...(by ? { stoppedBy: by } : {}),
      asker: w.asker,
      ...(row ? { qseq: row.qseq } : {}),
      ...(takeCard ? { heldTaskId: w.taskId } : {}),
    });
  }

  /** Cancel the queued rows that would answer one message. Returns how many. */
  /** Work that waited for a full account was told as a turn that goes on, so its end is told as that turn's end: everyone who follows it hears it, also after a restart. */
  function tellHeldEnd(st: ThreadState, row: QueueItem, reason: string, by?: StoppedBy): void {
    if (row.heldUntil === undefined || row.turnId === undefined) return;
    emit({
      type: "turn.cancelled",
      threadId: st.thread.id,
      turnId: row.turnId,
      agentId: row.agentId,
      reason,
      ...(by ? { stoppedBy: by } : {}),
      asker: row.from.startsWith("usr_") ? row.from : st.thread.starter,
      qseq: row.qseq,
    });
  }

  function dropRows(threadId: string, messageId: string): number {
    let n = 0;
    const all = queue.list(threadId);
    for (const row of all) {
      if (row.messageId !== messageId) continue;
      // a message that would be read in the turn of another row that still waits is dropped too
      const read = row.state === "consumed" && all.some((r) => r.qseq === row.into && r.state === "queued");
      if (row.state !== "queued" && !read) continue;
      queue.setState(threadId, row.qseq, "cancelled");
      if (row.state === "queued") tellHeldEnd(need(threadId), row, "stop");
      n++;
      // what was to be read with this one waits by itself again: only this message was taken back
      for (const r of all)
        if (r.into === row.qseq && r.state === "consumed") queue.setState(threadId, r.qseq, "queued");
    }
    return n;
  }

  /** The Stop on the queue row, only while the row is still this host's running one (another host that took the thread over owns it from then on). */
  function markStopping(threadId: string, qseq: number, why: string): void {
    // a Stop always answers: a store that cannot be written now leaves the turn stopped in memory, as before, and says so in the log
    try {
      if (queue.list(threadId).find((r) => r.qseq === qseq)?.state === "running")
        queue.setState(threadId, qseq, "stopping", why);
    } catch (e) {
      opts.log?.("a Stop could not be written on its queue row; it holds until this host stops", {
        threadId,
        qseq,
        error: e instanceof Error ? e.message : String(e),
      });
    }
  }

  /**
   * Was this agent's last finished turn in the thread stopped? Read from the queue rows, which outlive a restart: the newest row of the agent before this one that ran to an end. A stopped turn's
   * row ends cancelled (or still stopping, before recover) with the reason it was stopped; a queued message dropped unrun is cancelled with no reason and does not count. A turn that completed
   * after it ends the matter, so the note is read once.
   */
  function stoppedBefore(st: ThreadState, item: QueueItem): { why: string; ask: string; askId: string | null } | null {
    let last: QueueItem | undefined;
    for (const row of queue.list(st.thread.id)) {
      if (row.agentId !== item.agentId || row.qseq >= item.qseq) continue;
      // a turn put back for a host that was closing, or one whose lease was lost, is redelivered and goes on: it was never stopped by anyone
      const stopped =
        (row.state === "cancelled" || row.state === "stopping") &&
        row.stopReason !== undefined &&
        row.stopReason !== "closing" &&
        row.stopReason !== OWN_THREAD &&
        row.stopReason !== "lease";
      if (row.state === "done" || stopped) last = row;
    }
    if (!last || last.state === "done") return null;
    return {
      why: last.stopReason ?? "stop",
      ask: last.messageId ? (findMessage(st, last.messageId)?.body ?? "") : "",
      askId: last.messageId ?? null,
    };
  }

  /**
   * The talk a turn belongs to, as message numbers: from its first message up to the first of the talk after it. A wake that goes on with a parked turn belongs to the talk of the message that
   * started that turn; any other wake to the talk of now. A talk that can not be told cuts nothing.
   */
  async function talkOfTurn(
    st: ThreadState,
    item: QueueItem,
    parkedTurn: string | undefined,
    trigger: StoredMessage | null,
  ): Promise<{ first?: string; from?: number; until?: number; began?: { id: string; seq: number } }> {
    if (!opts.talkOf) return {};
    const messageId =
      item.ask ??
      item.messageId ??
      (parkedTurn === undefined ? undefined : beganWith(st.thread.id, (r) => r.turnId === parkedTurn));
    try {
      const { first, until } = await opts.talkOf({
        threadId: st.thread.id,
        agentId: item.agentId,
        ...(messageId ? { messageId } : {}),
      });
      const from = first === undefined ? undefined : (findMessage(st, first) ?? trigger)?.threadSeq;
      const end = until === undefined ? undefined : findMessage(st, until)?.threadSeq;
      const began = findMessage(st, messageId ?? null);
      return {
        ...(began ? { began: { id: began.id, seq: talkPlace(began) } } : {}),
        first: first ?? "",
        ...(from === undefined ? {} : { from }),
        ...(end === undefined ? {} : { until: end }),
      };
    } catch (e) {
      opts.log?.("the talk a turn belongs to could not be read, so it reads the whole chat", {
        threadId: st.thread.id,
        error: e instanceof Error ? e.message : String(e),
      });
      return {};
    }
  }

  /**
   * The history the next turn reads, with the stopped turn closed in it: an entry of the agent's own, STOPPED_MARK, right after the stopped ask (or after what the agent had written to it), so
   * the old ask and the new one are never one message to the model (the API merges a run of a person's messages into one).
   */
  function closedHistory(rows: readonly StoredMessage[], agentId: string, askId: string | null): StoredMessage[] {
    const out = [...rows];
    const at = askId ? out.findIndex((m) => m.id === askId) : -1;
    if (at < 0) return out;
    let end = at;
    for (let i = at + 1; i < out.length && out[i]!.author.kind === "agent" && out[i]!.author.id === agentId; i++)
      end = i;
    const ask = out[at]!;
    out.splice(end + 1, 0, {
      id: `${ask.id}:stopped`,
      threadId: ask.threadId,
      threadSeq: out[end]!.threadSeq,
      author: { kind: "agent", id: agentId },
      mentions: [],
      depth: ask.depth,
      body: STOPPED_MARK,
    });
    return out;
  }

  async function cancelRunning(st: ThreadState, run: Running, why: string, by?: StoppedBy): Promise<void> {
    if (run.cancelled) return;
    if (by) run.by = by;
    run.cancelled = true;
    run.why = why;
    // durable before anything answers: a restart before this turn has wound down finds its row stopping and closes it, rather than running it again (recover). A lost lease is not ours to write.
    if (why !== "lease") markStopping(st.thread.id, run.qseq, why);
    try {
      await run.session?.cancel();
    } catch {
      /* the turn is ending either way */
    }
  }

  function againFromHome(threadId: string, row: QueueItem): void {
    const was = opts.lostTurn?.(row);
    if (was !== undefined && opts.toolSafety) toolLog.drop(was);
    queue.setState(threadId, row.qseq, "queued");
  }

  /** Asked before an agent acts. Null lets it go; text says why it is not done. Only a turn for words typed on Home waits here, and only for its first act. */
  async function beforeAct(threadId: string, agentId: string): Promise<string | null> {
    const st = threads.get(threadId);
    if (!st || !opts.ownThread) return null;
    const run = st.running.get(agentId);
    if (!run) return leftForThread(queue.list(threadId), agentId) ? ACT_MOVED : null;
    if (!run.home) return null;
    if (run.cancelled) return run.why === OWN_THREAD ? ACT_MOVED : ACT_STOPPED;
    run.asking ??= whereItBelongs(st, run, run.home.messageId).finally(() => {
      delete run.asking;
    });
    return run.asking;
  }

  async function whereItBelongs(st: ThreadState, run: Running, messageId: string): Promise<string | null> {
    const id = st.thread.id;
    // on record before the chat is asked: a server that stops from here on asks again, and is given the same thread
    queue.about(id, run.qseq, HOME_OPENING);
    let where: "thread" | "here" | "gone";
    try {
      ({ where } = await opts.ownThread!({ threadId: id, messageId }));
    } catch (e) {
      opts.log?.("the thread of a job typed on Home could not be opened", { threadId: id, error: e instanceof Error ? e.message : String(e) });
      if (run.cancelled) return ACT_STOPPED;
      // the work goes on in the main chat, and the chat keeps that; had the thread opened after all, it says so, and nothing is done twice
      try {
        ({ where } = await opts.ownThread!({ threadId: id, messageId, stay: true }));
      } catch (again) {
        opts.log?.("a job typed on Home could not be kept in the main chat", { threadId: id, error: again instanceof Error ? again.message : String(again) });
        return run.cancelled ? ACT_STOPPED : ACT_LATER;
      }
    }
    // stopped while it was asked: that stands, and a job whose thread did open sees it there (stoppedOpening)
    if (run.cancelled) return ACT_STOPPED;
    if (where !== "here") {
      void cancelRunning(st, run, OWN_THREAD);
      return ACT_MOVED;
    }
    // from here on it is a turn like any other: what it does may not be done twice
    queue.about(id, run.qseq, null);
    delete run.home;
    return null;
  }

  /**
   * The chat is still ours. When another server had it meanwhile, everything that runs here lost it for good, also when that server has given it back since: it did this work, and what is still
   * written here would be a second answer.
   */
  function stillOurs(st: ThreadState): boolean {
    if (leases.renew(st.thread.id, opts.holder, now())) return true;
    for (const s of st.starting.values()) s.stop = "lease";
    for (const run of st.running.values()) {
      run.lostLease = true;
      void cancelRunning(st, run, "lease");
    }
    return false;
  }

  function kick(st: ThreadState): void {
    if (st.active) {
      st.nudge?.(); // the worker is waiting for turns to end: a message for an agent that is free starts now
      return;
    }
    st.active = true; // cleared synchronously by work() at every exit, so a message can never fall between "queue empty" and "worker gone"
    st.worker = work(st);
  }

  async function work(st: ThreadState): Promise<void> {
    const id = st.thread.id;
    try {
      await loop(st, id);
    } catch (e) {
      st.active = false; // a bug below must not leave the thread permanently "busy"
      throw e;
    }
  }

  /** A turn of this agent runs or is starting: the agent's next queued row waits (one turn per agent per thread). */
  const busy = (st: ThreadState, agentId: string): boolean => st.launched.has(agentId);

  /**
   * The scheduler of one thread. It starts every queued turn whose agent is free (in queue order), without waiting for the turns it started, and sleeps until one ends or a message arrives. The lease
   * is held while any turn runs and released when nothing is queued for a free agent and nothing is in flight.
   */
  async function loop(st: ThreadState, id: string): Promise<void> {
    const elsewhere = new Set<number>(); // rows another computer runs: they stay queued for it, and the rest of the chat goes on
    for (;;) {
      // another holder runs this thread: nothing new starts here, and the turns that still run end on their own (each finds the lease gone and ends as lost)
      if (st.inflight.size > 0) stillOurs(st);
      const held = leases.acquire(id, opts.holder, now()) !== null;
      // start everything that can start now
      while (held && st.active) {
        const next = queue.peek(id, (r) => !busy(st, r.agentId) && !elsewhere.has(r.qseq) && !notDue(r));
        if (!next) break;
        const where = opts.place ? opts.place(st.thread, next) : mine;
        if (where !== mine) {
          elsewhere.add(next.qseq);
          emit({ type: "agent.handoff", threadId: id, to: where });
          continue;
        }
        const parked = lockedPark.get(`${id}|${next.agentId}`);
        if (
          parked &&
          (now() - parked.since >= PARK_MAX_MS ||
            // what a person writes or presses is never dropped without a word: it is tried, and answered or failed where they see it
            (parked.repeat && next.from.startsWith("usr_") && next.kind !== "wake"))
        )
          lockedPark.delete(`${id}|${next.agentId}`);
        else if (parked) {
          // the Vault is still locked for this agent's turn: this message folds into the one waiting turn, which will answer the newest one
          if (next.messageId) parked.messageId = next.messageId;
          queue.setState(id, next.qseq, "cancelled");
          if (next.routine)
            emit({
              type: "routine.folded",
              threadId: id,
              agentId: next.agentId,
              qseq: next.qseq,
              code: parked.code,
              asker: parked.asker,
              ...(parked.message ? { message: parked.message } : {}),
            });
          continue;
        }
        const job = jobOf(next.about);
        const ended = job && stoppedOpening(queue.list(job.threadId), job.messageId, next.agentId);
        if (ended) {
          // the person pressed Stop on Home while this thread was being opened: that Stop meant this job
          queue.setState(id, next.qseq, "cancelled", ended);
          emit({
            type: "turn.cancelled",
            threadId: id,
            turnId: `lost:${id}:${next.qseq}`,
            agentId: next.agentId,
            reason: ended,
            asker: next.from.startsWith("usr_") ? next.from : st.thread.starter,
            qseq: next.qseq,
          });
          continue;
        }
        const item = takeWaiting(st, next);
        if (!item) break;
        launch(st, item);
      }
      if (st.inflight.size === 0) {
        if (held) leases.release(id, opts.holder);
        st.active = false;
        return;
      }
      const woken = new Promise<void>((resolve) => {
        st.nudge = resolve;
      });
      await Promise.race([...st.inflight, woken]);
      st.nudge = null;
      if (!st.active) {
        // the host is closing: let the turns that run end, what is queued waits for the next start
        while (st.inflight.size > 0) await Promise.race([...st.inflight]);
        if (held) leases.release(id, opts.holder);
        return;
      }
    }
  }

  /**
   * The waiting messages one wake of an agent reads: the oldest one and those right behind it that could have been the same turn. Same person, same access, same payer, so nobody's words run with
   * someone else's rights; a poke, an interrupt, a wake or a turn that goes on from its journal stays alone. The first that does not fit ends the list, so the order holds.
   */
  function waitingWith(st: ThreadState, next: QueueItem): QueueItem[] {
    const id = st.thread.id;
    const messageOf = (r: QueueItem): StoredMessage | null =>
      r.kind !== "message" || pokeRows.has(`${id}:${r.qseq}`) || resumes.has(rowKey(id, r.qseq)) || goesOn(r) || isHome(r.about)
        ? null
        : findMessage(st, r.messageId);
    const group = [next];
    let last = messageOf(next);
    if (!last) return group;
    const payer = payerOf(st, next);
    let chars = last.body.length;
    const behind = queue
      .list(id)
      .filter((r) => r.state === "queued" && r.agentId === next.agentId && r.qseq > next.qseq && !notDue(r))
      .sort((a, b) => a.qseq - b.qseq);
    for (const r of behind) {
      const m = messageOf(r);
      if (!m || group.length >= MAX_TOGETHER || chars + m.body.length > MAX_TOGETHER_CHARS) break;
      const p = payerOf(st, r);
      const same =
        r.from === next.from &&
        r.routine === next.routine &&
        r.priority === next.priority &&
        m.author.kind === last.author.kind &&
        p.asker === payer.asker &&
        p.reason === payer.reason &&
        p.personless === payer.personless &&
        // the answer counts its hops from the newest message, so an older one may not have come further
        m.depth >= last.depth &&
        (!opts.place || opts.place(st.thread, r) === mine);
      if (!same) break;
      group.push(r);
      chars += m.body.length;
      last = m;
    }
    return group;
  }

  /** Take `next` and what is read with it off the queue as one running row: the newest message carries the turn. One step, so a server that stops here leaves them all waiting or all taken. */
  function takeWaiting(st: ThreadState, next: QueueItem): QueueItem | null {
    const id = st.thread.id;
    const group = waitingWith(st, next);
    const carrier = group[group.length - 1]!;
    const older = group.slice(0, -1);
    const item = together(() => {
      if (older.length > 0)
        queue.fold(
          id,
          carrier.qseq,
          older.map((r) => r.qseq),
        );
      return queue.dequeue(id, (r) => r.qseq === carrier.qseq);
    });
    for (const r of older) {
      enqueuedHr.delete(`${id}:${r.qseq}`);
      emit({ type: "queue.consumed", threadId: id, qseq: r.qseq, messageId: r.messageId });
    }
    return item;
  }

  /** Start one turn and do not wait for it: when it ends the scheduler is woken (it may be the agent's next queued turn that can start now). */
  function launch(st: ThreadState, item: QueueItem): void {
    const starting: Starting = { agentId: item.agentId, qseq: item.qseq, from: item.from };
    st.starting.set(item.agentId, starting);
    st.launched.add(item.agentId);
    // the chat as it is now is what this turn reads (not what other agents post while it starts): turns taken off the queue in one pass all see the same chat
    const seen = st.messages.length > 0 ? st.messages[st.messages.length - 1]!.threadSeq : 0;
    const p: Promise<void> = runTurn(st, item, seen)
      .catch((e: unknown) => {
        opts.log?.("a turn threw out of the engine", {
          threadId: st.thread.id,
          qseq: item.qseq,
          error: e instanceof Error ? e.message : String(e),
        });
        // the row must not stay running (a sibling turn keeps the lease alive, so no sweep would close it): it ends here and the chat hears of it once
        try {
          if (st.running.get(item.agentId)?.qseq === item.qseq) st.running.delete(item.agentId); // a turn that threw leaves no stale run behind
          if (
            !st.running.has(item.agentId) &&
            queue.list(st.thread.id).find((r) => r.qseq === item.qseq)?.state === "running"
          ) {
            queue.setState(st.thread.id, item.qseq, "done");
            emit({
              type: "turn.failed",
              threadId: st.thread.id,
              turnId: `lost:${st.thread.id}:${item.qseq}`,
              agentId: item.agentId,
              code: "engine_error",
              qseq: item.qseq,
            });
          }
        } catch {
          /* the log has it */
        }
      })
      .finally(() => {
        if (st.starting.get(item.agentId) === starting) st.starting.delete(item.agentId);
        st.inflight.delete(p);
        st.launched.delete(item.agentId);
      });
    st.inflight.add(p);
  }

  function payerOf(
    st: ThreadState,
    item: QueueItem,
  ): { asker: string; reason: "starter" | "steerer"; personless?: true } {
    // a person's message, a Job's line or an agent's message that speaks for someone: its row's `from` is that person, not the agent that wrote it
    const said = item.kind === "message" || item.kind === "interrupt" ? findMessage(st, item.messageId) : null;
    const personFrom =
      said?.author.kind === "person" || (said !== null && said !== undefined && item.from !== said.author.id);
    // an agent's message with no person behind it never borrows the starter's access, account or Vault: the turn is refused (no_asker)
    if (said && said.author.kind === "agent" && item.from === said.author.id)
      return { asker: st.thread.starter, reason: "starter", personless: true };
    if (personFrom && item.from !== st.thread.starter) return { asker: item.from, reason: "steerer" };
    // a wake runs for the person it names (who set the Routine, who asked for the work that goes on after a wait or a helper), never for whoever started the chat. One that names nobody is refused (no_asker)
    if (item.kind === "wake" && !item.from) return { asker: st.thread.starter, reason: "starter", personless: true };
    if (item.kind === "wake" && item.from !== st.thread.starter) return { asker: item.from, reason: "steerer" };
    return { asker: st.thread.starter, reason: "starter" };
  }

  function steerBoundary(st: ThreadState, run: Running, turn: TurnRow): void {
    if (!run.session) return;
    // a pause was asked for: this is the safe point (the call is done and its answer is on its way back); the turn stops here and keeps its place
    if (run.pausing !== undefined && !run.cancelled) {
      void cancelRunning(st, run, "paused");
      return;
    }
    const said = noted.get(turn.id);
    if (said && said.length > 0) {
      noted.delete(turn.id);
      for (const [k, n] of said.entries())
        run.session.inject({
          id: `note:${turn.id}:${++noteSeq}:${k}`,
          threadId: st.thread.id,
          threadSeq: 0,
          author: { kind: "agent", id: n.from },
          mentions: [],
          depth: 0,
          body: n.body,
        });
    }
    if (run.home) return;
    for (const row of queue.steerable(st.thread.id, run.agentId)) {
      if (notDue(row) || goesOn(row)) continue;
      const msg = findMessage(st, row.messageId);
      if (!msg) continue;
      // tied to this turn: it is as far as the turn is, and a turn that has to run again reads it again
      queue.fold(st.thread.id, run.qseq, [row.qseq]);
      emit({ type: "queue.consumed", threadId: st.thread.id, qseq: row.qseq, messageId: row.messageId });
      run.session.inject(msg);
      turn.injected += 1;
    }
  }

  function recordSpend(turn: TurnRow): void {
    if (turn.tokensIn + turn.tokensOut > 0)
      spendRows.push({
        agentId: turn.agentId,
        turnId: turn.id,
        payer: turn.paidBy ?? turn.asker,
        tokensIn: turn.tokensIn,
        tokensOut: turn.tokensOut,
      });
    if (spendRows.length > KEEP_TURNS) spendRows.splice(0, spendRows.length - KEEP_TURNS);
  }

  /** The newest messages the person this turn is for typed here, also from before the agent's last reply: after "make a test post", a question and "yes", the request still stands. */
  function saidBy(st: ThreadState, asker: string): string {
    const out: string[] = [];
    for (let i = st.messages.length - 1; i >= 0 && out.length < SAID_MESSAGES; i--) {
      const m = st.messages[i]!;
      if (m.author.kind === "person" && m.author.id === asker) out.push(m.body);
    }
    return out.join("\n");
  }

  /** What this person wrote here since that agent's last answer: what the answer now being written is an answer to. */
  function askedOf(st: ThreadState, agentId: string, asker: string): string {
    const from = st.messages.findLastIndex((m) => m.author.kind === "agent" && m.author.id === agentId);
    const said = st.messages.slice(from + 1).filter((m) => m.author.kind === "person" && m.author.id === asker);
    return said.map((m) => m.body).join("\n");
  }

  async function runTurn(st: ThreadState, item: QueueItem, seen: number): Promise<void> {
    let agent = st.thread.agents.find((a) => a.id === item.agentId);
    // A wake that continues a parked turn runs on the account that was paying, and answers the held call.
    const wait = item.kind === "wake" ? waits.forWake(st.thread.id, item.qseq) : null;
    const payer = payerOf(st, item);
    // The account that pays comes from engine.account.resolve when the host wires it; without it the engine keeps its own starter/steerer choice (unit tests).
    let resolveFailed = false;
    let resolveCode: string | undefined;
    let resolveMessage: string | undefined;
    let resolveRefused = false;
    // a chain with no person behind it stops and asks: nothing is admitted, resolved or paid for, and the chat says a person has to ask
    const orphan = !wait && payer.personless === true;
    const refused = orphan
      ? { code: "no_asker", message: "No person asked for this, so it did not run." }
      : opts.admit
        ? await opts
            .admit({
              threadId: st.thread.id,
              agentId: item.agentId,
              asker: wait?.asker ?? payer.asker,
              ...(item.kind === "wake" && !item.routine ? { wake: item.about ?? "" } : {}),
            })
            .catch(() => null)
        : null;
    const account =
      opts.resolveAccount && !refused
        ? await opts
            .resolveAccount({
              threadId: st.thread.id,
              agentId: item.agentId,
              askerId: wait?.asker ?? payer.asker,
              ...(item.routine
                ? { kind: "agent_work" as const }
                : item.kind === "wake"
                  ? { kind: "wake" as const }
                  : {}),
            })
            .catch((e: unknown) => {
              resolveFailed = true;
              resolveRefused = (e as { refused?: unknown } | null)?.refused === true;
              resolveCode = (e as { code?: unknown } | null)?.code as string | undefined;
              if (typeof resolveCode === "string" && resolveCode.startsWith("engine.") && e instanceof Error)
                resolveMessage = e.message;
              return null;
            })
        : undefined;
    // a refused personless turn is recorded for nobody: not the starter, whose access it never had
    // who the turn is for (whose folder and user it works in) is the person the engine found, never the account that pays: the account the Space or another person provides may be anyone's (F75)
    const asker = orphan ? "" : (wait?.asker ?? payer.asker);
    const reason = wait ? ("starter" as const) : payer.reason;
    // a turn a dead host left that had called tools (journal.ts): what it did is told to this one, and the calls that were in flight, if safe to ask again, are asked again under their old key (a read, or a call that
    // carries an idempotency key, which the server answers once), so nothing goes out twice
    let resumeText: string | undefined;
    const resumePlan = resumes.get(rowKey(st.thread.id, item.qseq));
    if (resumePlan) {
      resumes.delete(rowKey(st.thread.id, item.qseq));
      const replayed: Array<{ entry: (typeof resumePlan.replay)[number]; ok: boolean; summary: string }> = [];
      invalidateReads(resumePlan.turnId); // the resumed turn starts from a note, not from what it read before
      for (const e of resumePlan.replay) {
        const r = await runTool(
          opts.callTool,
          { id: e.callId, name: e.name, input: e.input },
          {
            threadId: st.thread.id,
            turnId: resumePlan.turnId,
            agentId: item.agentId,
            asker,
            ...(e.callKey === undefined ? {} : { callKey: e.callKey }),
          },
        );
        replayed.push({ entry: e, ok: r.ok, summary: mayBeDone(r.content) ? MAY_BE_DONE : summaryOf(r.content) });
      }
      resumeText = resumeNote(resumePlan.done, replayed, resumePlan.paused);
    }
    // whatever ended the try before (a server that stopped, a full account), this one takes over the list of what was done, with what the calls asked again just now answered: the try after it needs the whole list too
    const before = resumePlan ? resumePlan.turnId : goesOn(item) ? opts.lostTurn?.(item) : undefined;
    const did = before === undefined ? [] : toolLog.list(before);
    if (!resumePlan && goesOn(item)) {
      if (before !== undefined) invalidateReads(before);
      resumeText = limitNote(did);
    }
    // the wake continues a parked turn: that turn is over now, with the usage it had at the hold (the wake is its own row with its own)
    if (wait) {
      endParked(wait.turnId);
    }
    // a thread opened with no model on this agent (boot recovery opens from the chat's record, which names none when the chat runs on the agent's own): the turn runs on the model the resolver
    // chose for it, never on an empty one (release gate, 12 Nov 2026: every turn after a restart mid tool call went out with model "")
    if (agent && !agent.model) {
      const { model: _none, ...rest } = agent;
      agent = account?.model ? { ...rest, model: account.model } : rest;
    }
    const turn: TurnRow = {
      id: nextId("t"),
      threadId: st.thread.id,
      agentId: item.agentId,
      asker,
      ...(account?.payer ? { paidBy: account.payer } : {}),
      payerReason: reason,
      model: agent?.model ?? null,
      state: "running",
      traceId: nextId("tr"),
      qseq: item.qseq,
      kind: item.kind,
      routine: item.routine,
      startedAt: now(),
      endedAt: null,
      tokensIn: 0,
      tokensOut: 0,
      error: null,
      firstTokenOverheadMs: null,
      injected: 0,
      info: { ...(agent?.effort ? { effort: agent.effort } : {}), tools: [], switches: [] },
    };
    // why this turn was started: a turn that continues a held call carries the cause of the turn it continues (a resumed wake is a wake, a resumed message turn is a message turn); the wake of a call whose wait was not
    // recorded (a command-line engine's) is "resume", which no capability guards
    const pendingKey = `${st.thread.id}|${item.qseq}`;
    const parkedCause = pendingCause.get(pendingKey);
    pendingCause.delete(pendingKey);
    sweepPendingCause(st.thread.id);
    const cause = wait ? (wait.cause ?? "resume") : (parkedCause ?? item.kind);
    // the message that started a plain message or interrupt turn, from the queue row and the stored message (never from words)
    const startedBy =
      !wait && !parkedCause && (item.kind === "message" || item.kind === "interrupt") && item.messageId
        ? (() => {
            const m = findMessage(st, item.messageId);
            return m ? { messageId: item.messageId!, authorKind: m.author.kind, authorId: m.author.id } : undefined;
          })()
        : undefined;
    noteTurnStart(st.thread.id, item.agentId, turn.startedAt, cause, startedBy, { asker, words: saidBy(st, asker) }, item.qseq);
    const info = turn.info!;
    // the provider's dollar figure stands only when every call of the turn reported one
    let usages = 0,
      priced = 0;
    let lastCode = "";
    let failResetsAt: number | undefined;
    turnRows.push(turn);
    if (turnRows.length > KEEP_TURNS) turnRows.splice(0, turnRows.length - KEEP_TURNS);
    const run: Running = {
      turnId: turn.id,
      agentId: item.agentId,
      asker,
      qseq: item.qseq,
      session: null,
      cancelled: false,
      lostLease: false,
      // an engine that runs its own tools cannot be held between calls from here: a limit holds its next call at the hook instead
      cli: CLI_DRIVERS.has(account?.driver ?? ""),
      ...(item.about === HELLO ? { talkOnly: true } : {}),
      ...(isHome(item.about) && item.messageId !== null ? { home: { messageId: item.messageId } } : {}),
    };
    st.running.set(item.agentId, run);
    // a Stop that came while this turn was starting: it ends cancelled before anything runs (the session opens and is cancelled at once; the reply loop breaks on its first event)
    {
      const s0 = st.starting.get(item.agentId);
      st.starting.delete(item.agentId);
      if (s0?.stop !== undefined) {
        run.cancelled = true;
        run.why = s0.stop;
        run.lostLease = s0.stop === "lease";
        if (s0.by) run.by = s0.by;
      }
    }
    leases.setTurn(st.thread.id, opts.holder, turn.id);
    // this try takes over the list of what was done before it is on record itself, and only then lets the old list go: a server that stops in between finds it under one of the two
    // numbered anew: an engine that counts its calls from one in every try would else write its first call over the first one done
    did.forEach((e, i) => toolLog.put({ ...takenOver(e, now()), turnId: turn.id, callId: `before:${String(i).padStart(5, "0")}` }));
    // why the try before this one waited (unknown after a restart), read before the row takes this turn's id; a short wait for its turn at a budget is passed over, nobody was told of it
    const heldFor =
      item.heldUntil === undefined
        ? undefined
        : turnRows.findLast(
            (t) => t !== turn && t.threadId === st.thread.id && t.qseq === item.qseq && t.error?.code !== GOAL_BUDGET_BUSY,
          )?.error?.code;
    queue.began(st.thread.id, item.qseq, turn.id);
    emit({
      type: "turn.started",
      threadId: st.thread.id,
      turnId: turn.id,
      agentId: item.agentId,
      qseq: item.qseq,
      asker,
    });
    if (before !== undefined && did.length > 0) toolLog.drop(before);
    // the steps before this try are kept for didOf alone: after a yes, the parked turn's, with the call that waited now counted as it went
    const earlier = wait?.turnId ?? before;
    if (earlier !== undefined && opts.toolSafety) {
      const said = wait?.resolution;
      const parked = wait ? toolLog.list(wait.turnId).map((e): JournalEntry => (e.callId === wait.callId && e.state === "held" ? { ...e, state: said?.approved && said.result.ok ? "done" : "failed" } : e)) : [];
      [...toolLog.list(didKey(earlier)), ...parked].forEach((e, i) => toolLog.put({ ...e, turnId: didKey(turn.id), callId: String(i).padStart(5, "0") }));
      toolLog.drop(didKey(earlier));
    }
    // The same beat watches for a session that went quiet: no event for idleMs and no tool running ends the turn as turn_timeout.
    let lastSeen = hr();
    let inTool = false;
    /** the account is full in the middle of the work and another one is ready: the row starts again at once on that one */
    let goOnNow = false;
    /** the steps an engine that runs its own tools has begun and not finished, as they are on record */
    const ownOpen = new Map<string, JournalEntry>();
    let hush: (e: Error) => void = () => undefined;
    const quiet = new Promise<never>((_, reject) => {
      hush = reject;
    });
    quiet.catch(() => undefined);
    const stopBeat = schedule(() => {
      // a store that is gone (the host shut down under a running turn) ends the beat quietly: a throw out of a timer would take the whole process with it
      let held: boolean;
      try {
        held = stillOurs(st);
      } catch {
        stopBeat();
        return;
      }
      if (held && !inTool && hr() - lastSeen > (ownOpen.size > 0 ? Math.max(idleMs, OWN_STEP_MS) : idleMs))
        hush(Object.assign(new Error("the session went quiet"), { code: "turn_timeout" }));
    }, HEARTBEAT_MS);

    const started = findMessage(st, item.messageId);
    let trigger = started;
    let waiting = queue
      .list(st.thread.id)
      .filter((r) => r.into === item.qseq && r.state === "consumed")
      .map((r) => findMessage(st, r.messageId))
      .filter((m) => m !== null)
      .filter((m) => m.body.trim() !== "" && !isHidden(st, m))
      .sort((a, b) => a.threadSeq - b.threadSeq);
    // what was said while the turn ran before a restart came after the message that started it: it is read in that order
    if (trigger && waiting.some((m) => m.threadSeq > trigger!.threadSeq)) {
      const all = [...waiting, trigger].sort((a, b) => a.threadSeq - b.threadSeq);
      trigger = all[all.length - 1]!;
      waiting = all.slice(0, -1);
    }
    let paying: ResolvedAccount | null | undefined = account;
    let hooksAsked = false;
    /** The turn came to an end of its own (the driver said done, or the engine ended it), not only its stream. */
    let finished = false;
    let parked: { callId: string; name: string; held: HeldCall } | null = null;
    /** The task of a wait written before the session closed (putWait), or null. */
    let earlyWait: string | null = null;
    const putWait = (p: { callId: string; name: string; held: HeldCall }): string => {
      waits.put({
        taskId: p.held.taskId,
        threadId: st.thread.id,
        turnId: turn.id,
        agentId: turn.agentId,
        callId: p.callId,
        toolName: p.name,
        asker: turn.asker,
        runId: p.held.runId ?? null,
        at: now(),
        resolution: null,
        cause,
        wakeQseq: null,
      });
      return p.held.taskId;
    };
    const dropWait = (taskId: string): void => {
      const w = waits.get(taskId);
      if (!w) return;
      waits.remove(taskId);
      if (w.wakeQseq !== null && w.wakeQseq >= 0) queue.setState(st.thread.id, w.wakeQseq, "cancelled");
    };
    /** A held call takes the one waiting place of its card, in the same step as it is looked at. Another turn has it, in this chat or another: this one is told so and goes on, for only one turn is woken by the answer. */
    const holdOrTell = (c: { id: string; name: string }, r: ToolRunResult): ToolRunResult => {
      if (!r.held || run.cancelled || run.lostLease) return r;
      const other = waits.get(r.held.taskId);
      if (other && other.turnId !== turn.id) {
        emit({ type: "turn.asked_elsewhere", threadId: st.thread.id, turnId: turn.id, agentId: turn.agentId });
        return ASKED_ELSEWHERE;
      }
      if (parked === null) {
        parked = { callId: c.id, name: c.name, held: r.held };
        earlyWait = putWait(parked);
      }
      return r;
    };
    const asked: string[] = [];
    let afterTool = false;
    let reply = "";
    const end = createFinish(opts.checkDone, { threadId: st.thread.id, turnId: turn.id, agentId: item.agentId, asker }, () => askedOf(st, item.agentId, asker));
    let began: { id: string; seq: number } | undefined;
    let mentions: readonly RouteMention[] = [];
    let blockIdx = 0;
    let pending = "";
    let lastFlush = hr();
    const flush = (kind: string): void => {
      if (kind === "text" && pending === "") return;
      pending = "";
      emit({ type: "turn.block", threadId: st.thread.id, turnId: turn.id, idx: blockIdx++, kind });
      lastFlush = hr();
    };
    // stopped before it ran (a Stop pressed while it was starting): nothing more happens, no session, no hook, no prompt, and no Unblock asking for an account (review F1, F2)
    const stoppedEarly = (): never => {
      throw Object.assign(new Error("stopped before it started"), { code: "cancelled" });
    };
    try {
      if (run.cancelled) stoppedEarly();
      // a server stopped while the job's thread was being opened: where it belongs is settled before anything is said here
      if (item.about === HOME_OPENING && (await beforeAct(st.thread.id, item.agentId)) !== null) {
        if (run.cancelled) stoppedEarly();
        throw Object.assign(new Error("the thread of this job could not be opened"), { code: "engine_error" });
      }
      if (refused) throw Object.assign(new Error(refused.message), { code: refused.code });
      if (!agent) throw Object.assign(new Error("agent is not in this thread"), { code: "unknown_agent" });
      if (account === null && resolveFailed)
        throw Object.assign(new Error(resolveMessage ?? "the account could not be resolved just now"), {
          code: typeof resolveCode === "string" ? resolveCode : "account_unavailable",
          ...(resolveRefused ? { refused: true } : {}),
        }); // a resolver that is down is not "no key": no Unblock
      if (account === null) {
        // Nobody has a usable key for this turn: no session, the turn ends as failed (no_account) until they add one.
        try {
          await opts.onNoAccount?.({
            threadId: st.thread.id,
            turnId: turn.id,
            agentId: item.agentId,
            asker,
            routine: item.routine,
          });
        } catch {
          /* the Unblock is best effort; the turn still ends as no_account */
        }
        throw Object.assign(new Error("no account can pay for this turn"), { code: "no_account" });
      }
      const talk = await talkOfTurn(st, item, wait?.turnId, trigger);
      began = talk.began;
      const inTalk = (m: StoredMessage): boolean =>
        talkPlace(m) >= (talk.from ?? 0) && talkPlace(m) < (talk.until ?? Infinity);
      const failedRefs: string[] = [];
      let onlyRefusedKeys = true;
      const busyTried = new Set<string>();
      let modelSwitches = 0;
      for (;;) {
        const session = await opts.openSession({
          threadId: st.thread.id,
          agent,
          asker,
          turnId: turn.id,
          traceId: turn.traceId,
          ...(paying ? { account: paying } : {}),
          ...(talk.first === undefined ? {} : { talkFrom: talk.first }),
          ...(item.about === HELLO ? { tools: "none" as const, talk: true } : {}),
        });
        run.session = session;
        // what really runs is what the record keeps: a session that says its model (a swapped or limited one) wins over the one the chat asked for, and a swap to the account's own default is not the asked model
        {
          const ran = (session as { model?: unknown }).model;
          if (typeof ran === "string") turn.model = ran;
          else if (paying?.modelFallback) turn.model = paying.modelFallback.to ?? null;
          else if (paying?.useModel) turn.model = paying.useModel;
        }
        // a Stop that came while the session was opening: the session is let go and nothing is sent (review F1)
        if (run.cancelled) {
          await session.cancel();
          stoppedEarly();
        }
        // the license, for every turn and for a parked turn that resumes (the hooks below are skipped on a resume): no turn runs on a Space with no
        // active license, whoever woke it. The person reads the notice itself, under its own failure code.
        if (opts.hooks?.licenseRefusal) {
          const no = await opts.hooks.licenseRefusal();
          if (no) throw Object.assign(new Error(no.reason), { code: no.code });
        }
        // the hooks layer, for every driver alike: once per turn, however many accounts it tries
        const hookNotes: string[] = [];
        if (opts.hooks && !hooksAsked && !wait) {
          hooksAsked = true;
          const base = {
            agentId: item.agentId,
            asker,
            threadId: st.thread.id,
            turnId: turn.id,
            threadKind: st.thread.kind,
            engine: CLI_DRIVERS.has(paying?.driver ?? "") ? paying!.driver : "api",
            source: "engine" as const,
          };
          const ask = (f: Parameters<HooksPort["fire"]>[0]): ReturnType<HooksPort["fire"]> =>
            opts.hooks!.fire(f).catch(() => ({ block: null, notes: [], ran: 0 })); // a hook layer that fails says nothing
          const stop = (v: { block: { reason: string } | null; notes: string[] }): void => {
            hookNotes.push(...v.notes);
            if (v.block)
              throw Object.assign(new Error(`A hook stopped this: ${v.block.reason}`), { code: "hook_blocked" });
          };
          stop(await ask({ ...base, event: "session.start" }));
          if (st.thread.kind === "helper")
            stop(await ask({ ...base, event: "helper.start", ...(agent.name ? { title: agent.name } : {}) }));
          // every message this turn reads passes the hook, not only the newest
          for (const m of [...waiting, trigger])
            stop(await ask({ ...base, event: "prompt.submit", prompt: m?.body ?? "" }));
        }
        if (opts.onTurnStart && !wait && CLI_DRIVERS.has(paying?.driver ?? ""))
          await opts
            .onTurnStart({
              threadId: st.thread.id,
              turnId: turn.id,
              agentId: item.agentId,
              asker,
              messageId: item.messageId ?? null,
              threadKind: st.thread.kind,
            })
            .catch(() => undefined);
        let switchTo: ResolvedAccount | null = null;
        const stopped = stoppedBefore(st, item);
        const stoppedAsk = findMessage(st, stopped?.askId ?? null);
        // work stopped in another talk is not brought up in this one
        const stoppedTurn = stoppedAsk && !inTalk(stoppedAsk) ? null : stopped;
        const untold = toolLog.list(untoldKey(st.thread.id, item.agentId));
        // a routine's own run hears of it too, and leaves it for the answer to a person
        if (untold.length > 0 && item.routine !== true) toldOf.set(turn.id, untoldKey(st.thread.id, item.agentId));
        const generation = opts.generationOf?.(st.thread.id, item.agentId);
        // the jobs typed after this one wait for turns of their own, so they are not read here
        const upToSeq = run.home && trigger ? Math.min(seen, trigger.threadSeq) : seen;
        const upTo = st.messages.filter((m) => m.threadSeq <= upToSeq && inTalk(m) && !isHidden(st, m));
        const recent = upTo.slice(-(pokeRows.has(`${st.thread.id}:${item.qseq}`) ? POKE_WINDOW : historyWindow));
        const read = withoutMoved(recent, queue.list(st.thread.id), item.agentId);
        const input = {
          threadId: st.thread.id,
          turnId: turn.id,
          measured: (parts: ContextParts) => { info.parts = parts; },
          qseq: item.qseq,
          agent,
          trigger,
          ...(waiting.length > 0 ? { waiting } : {}),
          asker,
          history: stoppedTurn ? closedHistory(read.history, item.agentId, stoppedTurn.askId) : read.history,
          ...(item.kind === "wake" ? { wake: true } : {}),
          ...(generation !== undefined ? { generation } : {}),
          ...(talk.from === undefined ? {} : { fromSeq: talk.from }),
          ...(end.on ? { checked: true } : {}),
          listeners: st.thread.agents
            .filter((a) => a.mode === "listen" && a.id !== agent.id)
            .map((a) => (a.role === undefined ? { id: a.id } : { id: a.id, role: a.role })),
          // a stopped turn of this agent before this one is closed in what the model reads (stopNote), together with any note a hook left
          ...((): { notice?: string } => {
            const stopped = stoppedTurn;
            // asked together with other agents (a round of independent answers): one headline line first, so the round table can set the answers side by side and claim agreement only when the headlines match
            const inRound = item.kind === "message" && askedAll.get(st.thread.id)?.has(item.agentId) === true;
            const notes = [
              ...(item.about === HELLO ? [HELLO_NOTE] : []),
              ...(isHome(item.about) ? [HOME_NOTE] : []),
              ...(read.moved ? [MOVED_NOTE] : []),
              ...(stopped ? [stopNote(stopped.why, stopped.ask)] : []),
              ...(inRound ? [ROUND_NOTE] : []),
              ...(untold.length > 0 ? [untoldNote(untold)] : []),
              ...(resumeText ? [resumeText] : []),
              ...hookNotes,
            ];
            return notes.length > 0 ? { notice: notes.join("\n") } : {};
          })(),
          ...(wait && wait.resolution
            ? {
                resumed: {
                  taskId: wait.taskId,
                  callId: wait.callId,
                  toolName: wait.toolName,
                  approved: wait.resolution.approved,
                  result: wait.resolution.result,
                },
              }
            : {}),
        };
        if (wait) waits.remove(wait.taskId);
        const t0 = enqueuedHr.get(`${item.threadId}:${item.qseq}`) ?? hr();
        let ended = false;
        // A step that asks for several tools: the calls are collected (the session yields them, then tool_wait) and run together when they are independent reads; everything else runs after, one at a time, in order.
        const parallel = session.parallelTools === true && opts.toolClass !== undefined;
        const batch: { id: string; name: string; input: unknown }[] = [];
        const runBatch = async (
          calls: readonly { id: string; name: string; input: unknown }[],
        ): Promise<"ok" | "parked" | "cancelled"> => {
          const toolCtx = {
            threadId: st.thread.id,
            turnId: turn.id,
            agentId: item.agentId,
            asker,
            startedAt: turn.startedAt,
          };
          const cap = Math.max(1, opts.maxParallel ?? MAX_PARALLEL);
          const results = new Map<string, ToolRunResult>();
          const traces = new Map<string, ToolTrace | null>();
          for (const c of calls)
            traces.set(c.id, traceTool(info, { id: c.id, name: c.name, startedAt: now(), ...detailOf(c.input) }));
          const done = (c: { id: string }, r: ToolRunResult): void => {
            results.set(c.id, r);
            const tr = traces.get(c.id);
            if (tr) {
              tr.endedAt = now();
              tr.ok = r.ok;
              if (r.held) tr.held = r.held.taskId;
            }
          };
          const reads = calls.filter((c) => opts.toolClass!(c.name) === "read");
          const rest = calls.filter((c) => !reads.includes(c));
          inTool = true;
          try {
            for (let i = 0; i < reads.length && !run.cancelled && !run.lostLease && parked === null; i += cap) {
              const wave = reads.slice(i, i + cap);
              const settled = await Promise.allSettled(wave.map((c) => runTool(opts.callTool, c, toolCtx)));
              settled.forEach((s, k) => {
                const c = wave[k]!;
                const r: ToolRunResult =
                  s.status === "fulfilled"
                    ? s.value
                    : { ok: false, content: { code: "tool_error", message: "the tool failed" } };
                done(c, holdOrTell(c, r));
              });
            }
            for (const c of rest) {
              if (run.cancelled || run.lostLease || parked !== null) break;
              done(c, holdOrTell(c, await runTool(opts.callTool, c, toolCtx)));
            }
          } finally {
            inTool = false;
            lastSeen = hr();
          }
          if (run.cancelled || run.lostLease) return "cancelled";
          // results go back in the order the model asked, a held call's has none (the turn parks on it)
          for (const c of calls) {
            const r = results.get(c.id);
            if (!r || r.held) continue;
            session.sendToolResult(c.id, { ok: r.ok, content: r.content });
            addResult(info.parts, r.content);
            flush("tool_result");
          }
          if (parked !== null) return "parked";
          steerBoundary(st, run, turn);
          return "ok";
        };
        for await (const ev of guarded(session.send(input) as AsyncIterable<DriverEvent>, quiet)) {
          lastSeen = hr();
          if (run.cancelled || run.lostLease) break;
          if (batch.length > 0 && ev.type !== "tool_call") {
            const calls = batch.splice(0, batch.length);
            const how = await runBatch(calls);
            if (how === "cancelled") break;
            if (how === "parked") {
              ended = true;
              break;
            }
          }
          switch (ev.type) {
            case "text":
            case "thinking":
              if (turn.firstTokenOverheadMs === null)
                turn.firstTokenOverheadMs = Math.max(0, hr() - t0 - (session.providerLatencyMs ?? 0));
              info.firstTokenAt ??= now();
              if (ev.type === "text") {
                // text that comes after a tool step is a new paragraph, not a continuation: "A." then a tool then "B." reads "A.\n\nB.", never "A.B."
                const text =
                  afterTool && reply !== "" && !/\s$/.test(reply) && !/^\s/.test(ev.text) ? `\n\n${ev.text}` : ev.text;
                afterTool = false;
                reply += text;
                pending += text;
                if (hr() - lastFlush >= blockMs) flush("text");
              }
              break;
            case "tool_call": {
              flush("text");
              flush("tool_call");
              afterTool = true;
              queue.touch(st.thread.id, item.qseq);
              opts.onStep?.(turn);
              if (parallel) {
                batch.push({ id: ev.id, name: ev.name, input: ev.input });
                break;
              }
              inTool = true;
              const trace = traceTool(info, { id: ev.id, name: ev.name, startedAt: now(), ...detailOf(ev.input) });
              const got = await runTool(
                opts.callTool,
                { id: ev.id, name: ev.name, input: ev.input },
                {
                  threadId: st.thread.id,
                  turnId: turn.id,
                  agentId: item.agentId,
                  asker,
                  startedAt: turn.startedAt,
                  said: saidBy(st, asker),
                },
              ).finally(() => {
                inTool = false;
                lastSeen = hr();
              });
              const result = holdOrTell(ev, got);
              if (trace) {
                trace.endedAt = now();
                trace.ok = result.ok;
                if (result.held) trace.held = result.held.taskId;
              }
              if (result.parkOn) asked.push(result.parkOn.blockId);
              if (run.cancelled || run.lostLease) break;
              if (result.parkOn && !result.held) {
                // ask_question: the card is in the chat and a task is in Needs you; the turn stops here and the answer wakes the agent, so nothing more is said or asked meanwhile
                parked = { callId: ev.id, name: ev.name, held: { taskId: result.parkOn.blockId } };
                ended = true;
                break;
              }
              if (result.held) {
                // Held at the Gate: no mode, Ask, Allow or Auto, turns this into a result. The turn parks on the task (holdOrTell).
                ended = true;
                break;
              }
              session.sendToolResult(ev.id, { ok: result.ok, content: result.content });
              addResult(info.parts, result.content);
              flush("tool_result");
              steerBoundary(st, run, turn);
              break;
            }
            case "block":
              // a note for the turn's Details only (engine/loop.ts): kept on the turn, never posted in the chat
              // a notice the person is shown on the turn (engine/loop.ts "notice": the pictures that could not go to the model): kept with the turn's notes, and shown as a block of its own
              if (ev.kind === "turn_note" || ev.kind === "notice") {
                const text = (ev.payload as { text?: unknown } | undefined)?.text;
                if (typeof text === "string" && text !== "") info.notes = [...(info.notes ?? []), text];
                if (ev.kind === "turn_note") break;
              }
              // an engine that runs its own tools reports them as blocks: the same line is crossed
              noteBlock(info, ev.kind, ev.payload, now());
              if (ev.kind === "tool_call") opts.onStep?.(turn);
              // what a program's own tools answered is read too
              if (ev.kind === "tool_result") addOwnResult(info.parts, ev.payload);
              queue.touch(st.thread.id, item.qseq);
              if (ev.kind === "tool_call" || ev.kind === "tool_result") {
                // an engine that runs its own tools: a step is on record when it begins and when it ends, so a turn cut off in between knows which one to look at (journal.ts)
                const p = (ev.payload ?? {}) as { id?: unknown; name?: unknown; ok?: unknown; launched?: unknown; detail?: unknown; result?: unknown; wrapped?: unknown };
                const callId = typeof p.id === "string" ? p.id : `own:${turn.id}:${now()}`;
                const name = typeof p.name === "string" ? p.name : "a tool";
                const begun = ownOpen.get(callId);
                const entry: JournalEntry | undefined =
                  ev.kind === "tool_call"
                    ? { threadId: st.thread.id, turnId: turn.id, callId, name, input: null, safety: p.wrapped === true ? "unsafe" : (opts.toolSafety?.(name.replace(/^mcp__vyre__/, "")) ?? "unsafe"), state: "started", own: true, at: now() }
                    : begun && { ...begun, ...(ev.args === undefined ? {} : { input: scrubInput(ev.args).value }), state: p.ok === false ? "failed" : "done", summary: summaryOf(scrubInput(p.result ?? p.detail ?? "").value) || "finished", endedAt: now() };
                if (ev.kind === "tool_call") ownOpen.set(callId, entry!);
                else ownOpen.delete(callId);
                // work it only started in the background ends with the program: its record stays open
                if (opts.toolSafety && entry && p.launched !== true)
                  try {
                    toolLog.put(entry);
                  } catch (e) {
                    // the step runs in the engine already, so the turn goes on; only a restart would not know of it
                    opts.log?.("a step an engine ran itself could not be written to the journal", { turnId: turn.id, error: e instanceof Error ? e.message : String(e) });
                  }
              }
              flush("text");
              flush(ev.kind);
              steerBoundary(st, run, turn);
              break;
            case "usage":
              turn.tokensIn += ev.inputTokens;
              turn.tokensOut += ev.outputTokens;
              // the driver says which model ran: an agent that picked none runs on the engine's own default, and a turn moved to a Space account's model ran on that one. That is the turn's model, never "unknown"
              if (ev.model) turn.model = ev.model;
              if (ev.contextTokens !== undefined) info.contextTokens = ev.contextTokens;
              if (ev.contextWindow !== undefined) {
                info.contextWindow = ev.contextWindow;
                reportWindow(ev.model ?? turn.model, ev.contextWindow);
              }
              usages += 1;
              if (ev.contextTokens !== undefined) info.contextTokens = ev.contextTokens;
              if (ev.model) turn.model = ev.model; // what the engine says it ran is what is recorded
              if (ev.cacheReadTokens !== undefined)
                info.cacheReadTokens = (info.cacheReadTokens ?? 0) + ev.cacheReadTokens;
              if (ev.cacheWriteTokens !== undefined)
                info.cacheWriteTokens = (info.cacheWriteTokens ?? 0) + ev.cacheWriteTokens;
              if (ev.reasoningTokens !== undefined)
                info.reasoningTokens = (info.reasoningTokens ?? 0) + ev.reasoningTokens;
              if (ev.costUsd !== undefined) {
                priced += 1;
                info.costUsd = (info.costUsd ?? 0) + ev.costUsd;
              }
              try {
                opts.onUsage?.(turn);
              } catch (e) {
                // counting never touches the turn
                opts.log?.("what a turn used so far could not be passed on", { turnId: turn.id, error: e instanceof Error ? e.message : String(e) });
              }
              break;
            case "speed":
              (info.writes ??= []).push({ at: now(), tokens: ev.tokens, ms: ev.ms });
              if (info.writes.length > 200) info.writes.shift();
              try {
                opts.onSpeed?.(turn, info.writes.at(-1)!);
              } catch (e) {
                // a speed that could not be kept never touches the turn
                opts.log?.("a step's speed could not be kept", { turnId: turn.id, error: e instanceof Error ? e.message : String(e) });
              }
              break;
            case "limits":
              if (paying && opts.onLimits) {
                try {
                  void Promise.resolve(
                    opts.onLimits(paying, {
                      window: ev.window,
                      pct: ev.pct,
                      ...(ev.resetsAt !== undefined ? { resetsAt: ev.resetsAt } : {}),
                    }),
                  ).catch(() => undefined);
                } catch {
                  /* a limit reading is a convenience, never a reason to fail a turn */
                }
              }
              break;
            case "finishing": {
              const note = await end.first(reply);
              lastSeen = hr();
              // stopped while it was checked: a note nobody reads any more would be read by the next send
              if (note === null || run.cancelled || run.lostLease) break;
              flush("text");
              end.began(blockIdx);
              reply = "";
              afterTool = false;
              session.inject(note);
              break;
            }
            case "done":
              reply = await end.settle(reply);
              mentions = ev.mentions ?? [];
              ended = true;
              break;
            case "error": {
              // the engine broke off before it wrote the answer again: the first answer was whole, so it is the one that counts
              if (end.brokeOff(reply, blockIdx)) {
                reply = await end.settle("");
                ended = true;
                break;
              }
              lastCode = ev.code;
              // the stuck rule ended the turn (engine/loop.ts): it is stopped by the system, recorded as stuck, neither finished nor failed, and the person can write again
              if (ev.code === "engine.stuck") {
                flush("text");
                await cancelRunning(st, run, "stuck");
                ended = true;
                break;
              }
              // the turn reached its ceiling (engine/loop.ts CHECKPOINT_CODE): parked as a paused turn, session and place kept, for a person to continue (engine.resume_paused)
              if (ev.code === "engine.checkpoint") {
                flush("text");
                try {
                  await opts.onCheckpoint?.(turn);
                } catch {
                  // standard-ok: best effort by design: what failed is already handled, the comment says how
                  /* the ask is a convenience: the turn is parked either way, and its tile has Continue */
                }
                await cancelRunning(st, run, "paused");
                ended = true;
                break;
              }
              // An overloaded vendor before the turn said anything: the same account once more, then the backup below.
              if (ev.code === OVERLOADED && paying && reply === "" && blockIdx === 0 && !busyTried.has(paying.ref)) {
                busyTried.add(paying.ref);
                switchTo = paying;
                ended = true;
                break;
              }
              // The model is not there on this account, before the turn said anything: the next best model answers, and the person never retries by hand.
              if (
                ev.code === MODEL_GONE &&
                opts.nextModel &&
                paying &&
                reply === "" &&
                blockIdx === 0 &&
                modelSwitches < MAX_MODEL_SWITCHES
              ) {
                modelSwitches += 1;
                try {
                  switchTo = await opts.nextModel({
                    threadId: st.thread.id,
                    agentId: item.agentId,
                    askerId: asker,
                    account: paying,
                    message: ev.message,
                  });
                } catch (e) {
                  const code = (e as { code?: unknown } | null)?.code;
                  if (typeof code === "string") {
                    flush("text");
                    turn.error = { code, message: e instanceof Error ? e.message : code };
                    ended = true;
                    break;
                  }
                  switchTo = null;
                }
                if (switchTo) {
                  ended = true;
                  break;
                }
              }
              // A key that is refused or out of quota, before the turn said anything: the next account in the agent's order takes it, and the failed one is skipped.
              // In the middle of a job a full plan moves on too: this try ends, and the row starts again at once on the next account, told what is done (limitNote).
              const begunWork = reply !== "" || blockIdx !== 0;
              if (
                opts.nextAccount &&
                paying &&
                ACCOUNT_FAILURE.has(ev.code) &&
                (!begunWork || (PLAN_FULL.has(ev.code) && opts.toolSafety !== undefined && item.ownClock !== true && leftFull.get(rowKey(st.thread.id, item.qseq)) !== paying.ref)) &&
                failedRefs.length < MAX_FALLBACKS
              ) {
                onlyRefusedKeys &&= ev.code === "provider.auth_failed" && paying.kind === "api_key";
                try {
                  switchTo = await opts.nextAccount({
                    threadId: st.thread.id,
                    agentId: item.agentId,
                    askerId: asker,
                    unavailable: [...failedRefs, paying.ref],
                    ...(ev.code === OVERLOADED ? { why: "overloaded" as const } : onlyRefusedKeys ? { why: "refused" as const } : {}),
                  });
                } catch (e) {
                  // the next account is there but a person has to say yes first: the turn ends saying that, not with the limit it hit
                  const code = (e as { code?: unknown } | null)?.code;
                  if (typeof code === "string") {
                    flush("text");
                    turn.error = { code, message: e instanceof Error ? e.message : code, ...((e as { refused?: unknown } | null)?.refused === true ? { refused: true as const } : {}) };
                    if (ev.resetsAt !== undefined) failResetsAt = ev.resetsAt;
                    ended = true;
                    break;
                  }
                  switchTo = null;
                }
                if (switchTo && begunWork) {
                  goOnNow = true;
                  leftFull.set(rowKey(st.thread.id, item.qseq), paying.ref);
                  switchTo = null;
                } else if (switchTo) {
                  failedRefs.push(paying.ref);
                  ended = true;
                  break;
                }
              }
              flush("text");
              turn.error = {
                code: ev.code,
                message: ev.message,
                ...(ev.taskId !== undefined ? { taskId: ev.taskId } : {}),
              };
              if (ev.resetsAt !== undefined) failResetsAt = ev.resetsAt;
              ended = true;
              break;
            }
          }
          if (ended) break;
        }
        finished = ended;
        if (switchTo) {
          try {
            await session.close();
          } catch {
            /* dropped */
          }
          if (lastCode !== MODEL_GONE)
            info.switches.push({ at: now(), from: paying?.ref ?? "", to: switchTo.ref, why: lastCode });
          paying = switchTo;
          continue;
        }
        flush("text");
        break;
      }
    } catch (e) {
      const code = typeof (e as { code?: unknown }).code === "string" ? (e as { code: string }).code : "engine_error";
      if (!run.cancelled) turn.error = { code, message: e instanceof Error ? e.message : "the turn failed", ...((e as { refused?: unknown }).refused === true ? { refused: true as const } : {}) };
    } finally {
      stopBeat();
      pokeRows.delete(`${st.thread.id}:${item.qseq}`);
      // the card is in the chat from the moment the call is held, so the wait is written now, before the session is let go: an answer that lands while it closes finds the wait and
      // resumes it (release gate, 12 Nov: an Allow pressed during a slow close was lost, and the turn sat waiting). It is taken back below when the turn does not end parked.
      if (parked && !earlyWait && !run.cancelled && !run.lostLease && !turn.error) earlyWait = putWait(parked);
      // a hung session may never close: give it a few seconds, then drop it so the turn can end
      try {
        await Promise.race([
          run.session?.close(),
          new Promise<void>((done) => {
            const h = setTimeout(done, 5000);
            if (typeof h === "object" && "unref" in h) h.unref();
          }),
        ]);
      } catch {
        /* a session that will not close is dropped */
      }
      // the turn is over: a call that comes now (a command-line engine's session lives across turns) has no cause, so no guard that reads it applies
      clearTurnCause(st.thread.id, item.agentId);
    }

    const mineStill = !run.lostLease && leases.renew(st.thread.id, opts.holder, now());
    // the lease names a turn that still runs, none when the last one ends
    st.running.delete(item.agentId);
    {
      const last = [...st.running.values()].pop();
      leases.setTurn(st.thread.id, opts.holder, last ? last.turnId : null);
    }
    // a wait written early for a turn that does not end parked (stopped while closing) goes, and so does a wake an answer queued for it: nothing resumes into a dead turn. A lost lease
    // leaves it: the host that took the thread over owns the rows, and an answer there resumes the agent from the wait (as after a restart).
    if (earlyWait && mineStill && (run.cancelled || turn.error)) dropWait(earlyWait);
    if (!mineStill) {
      turn.endedAt = now();
      turn.state = "failed";
      turn.error ??= { code: "lease_lost", message: "another host took this thread" };
      return;
    } // the new holder owns the row
    if (parked && !run.cancelled && !turn.error) {
      settleInfo(info, paying ?? null, usages, priced);
      info.parkedAt = now();
      turn.state = "waiting";
      // written once: an answer that came while the session closed is on the row with its wake, and is kept (the wake runs next, from loop())
      if (!earlyWait || !waits.get(earlyWait)) putWait(parked);
      queue.setState(st.thread.id, item.qseq, "done");
      recordSpend(turn);
      // what the turn cost up to the hold is metered now: the wake is a new turn row with its own usage, and this one would otherwise stay at nothing
      try {
        await opts.onTurnEnd?.(turn, paying ?? null);
      } catch {
        /* metering must never fail the turn */
      }
      emit({
        type: "turn.waiting",
        threadId: st.thread.id,
        reason: "approval",
        turnId: turn.id,
        agentId: turn.agentId,
        taskId: parked.held.taskId,
        ...(parked.held.runId === undefined ? {} : { runId: parked.held.runId }),
        ...(parked.name ? { tool: parked.name } : {}),
      });
      // the question was answered while the turn was still parking: nothing will come for it again
      const { taskId } = parked.held;
      if (answeredEarly.delete(taskId)) waits.resolve(taskId, ANSWERED, NO_WAKE);
      if (waits.get(taskId)?.wakeQseq === NO_WAKE) endParked(turn.id);
      return;
    }
    // The server is stopping and closed the session under the turn. Its stream just ends, or ends in an error the closing caused; neither is an answer, and what was said so far is not the whole of it.
    if (opts.stopping?.() === true && !run.cancelled && (!finished || turn.error)) {
      turn.endedAt = now();
      turn.state = "cancelled";
      settleInfo(info, paying ?? null, usages, priced);
      st.active = false; // nothing new starts here
      // It had begun to act: its row stays running, exactly as after a power failure, and the next start looks in the journal whether it can go on (recover).
      if (queue.list(st.thread.id).find((r) => r.qseq === item.qseq)?.touched === true) return;
      together(() => {
        queue.setState(st.thread.id, item.qseq, "queued");
        if (wait) waits.put(wait); // the answer this wake carries was not used: the next try carries it
      });
      emit({
        type: "turn.cancelled",
        threadId: st.thread.id,
        turnId: turn.id,
        agentId: turn.agentId,
        reason: "closing",
      });
      return;
    }
    if (asked.length > 0) {
      try {
        await opts.onQuestionsLeft?.(turn, asked);
      } catch {
        /* a question that cannot be withdrawn stays in its chat */
      }
    }
    turn.endedAt = now();
    settleInfo(info, paying ?? null, usages, priced);
    if (run.cancelled) turn.state = "cancelled";
    else if (turn.error) turn.state = "failed";
    else turn.state = "completed";
    // the host is shutting down under the turn (its pool is closed): the message is not answered and not failed, it waits in the queue for the next start
    if (turn.error?.code === "engine.closing" && !run.cancelled) {
      turn.state = "cancelled";
      queue.setState(st.thread.id, item.qseq, "queued");
      emit({
        type: "turn.cancelled",
        threadId: st.thread.id,
        turnId: turn.id,
        agentId: turn.agentId,
        reason: "closing",
      });
      st.active = false;
      return;
    }
    if (!goOnNow) leftFull.delete(rowKey(st.thread.id, item.qseq));
    let toldBefore = false;
    // Completed work is marked done together with its answer, further down. Marked here, a server killed in between would call it done and have no answer to show.
    const markDone = (): void => queue.setState(st.thread.id, item.qseq, "done");
    // the account is full, also when the only other one costs money and nobody has said yes, or a goal's budget is used up: the work stays in the queue and goes on by itself. One that had begun to act goes on only when what it did was written down.
    if (turn.state === "failed" && WAITED_FOR.has(turn.error?.code ?? "") && item.ownClock !== true) {
      const acted = queue.list(st.thread.id).find((r) => r.qseq === item.qseq)?.touched === true;
      if (!acted || opts.toolSafety)
        turn.waits = goOnNow
          ? turn.endedAt
          : turn.error?.code === GOAL_BUDGET_BUSY
            ? busyHoldUntil(turn.endedAt, item.enqueuedAt)
            : LIFTED.has(turn.error?.code ?? "")
              ? budgetHoldUntil(turn.endedAt, item.enqueuedAt, heldFor !== turn.error?.code)
              : holdUntil(turn.endedAt, item.enqueuedAt, failResetsAt);
    }
    // failed only for something that lifts by itself or by a person (a full plan, a budget, paused AI), having done nothing: neither a loop to the brake nor the agent failing
    const onlyWaited = (): boolean =>
      turn.state === "failed" && WAITED_FOR.has(turn.error?.code ?? "") && queue.list(st.thread.id).find((r) => r.qseq === item.qseq)?.touched !== true;
    if (turn.state === "cancelled")
      queue.setState(st.thread.id, item.qseq, run.why === "paused" ? "paused" : "cancelled", run.why === OWN_THREAD ? OWN_THREAD : undefined);
    // it did nothing here: no later turn is told that something may have been done
    if (run.why === OWN_THREAD && opts.toolSafety) toolLog.drop(turn.id);
    else if (turn.waits !== undefined) {
      const until = turn.waits;
      const busy = turn.error?.code === GOAL_BUDGET_BUSY;
      const sameReason = heldFor === undefined || heldFor === turn.error?.code;
      // a budget has no time to tell, so a later look at it is never news; nor is a wait of seconds for a turn at it
      toldBefore =
        busy ||
        goOnNow || // the switch of accounts is said by its own card
        (sameReason &&
          (LIFTED.has(turn.error?.code ?? "")
            ? item.toldUntil !== undefined
            : !isNews(item.toldUntil, turn.endedAt, until)));
      together(() => {
        queue.hold(st.thread.id, item.qseq, until, !toldBefore);
        if (wait) waits.put(wait); // the answer this wake carries was not used: the next try carries it
      });
    } else if (turn.state === "failed") queue.setState(st.thread.id, item.qseq, "done", onlyWaited() ? "waited" : undefined);
    recordSpend(turn);
    // Work that waits can be stopped while this try is still being closed below. The Stop has told everyone then, so this try ends as stopped and does not say that it waits.
    const stoppedNow = (): boolean => {
      if (turn.waits === undefined) return false;
      if (queue.list(st.thread.id).find((r) => r.qseq === item.qseq)?.state !== "cancelled") return false;
      turn.state = "cancelled";
      return true;
    };
    if (opts.hooks && hooksAsked) {
      const base = {
        agentId: item.agentId,
        asker,
        threadId: st.thread.id,
        turnId: turn.id,
        threadKind: st.thread.kind,
        engine: CLI_DRIVERS.has(paying?.driver ?? "") ? paying!.driver : "api",
        source: "engine" as const,
        ok: turn.state === "completed",
      };
      try {
        await opts.hooks.fire({ ...base, event: "turn.end" });
        if (st.thread.kind === "helper") await opts.hooks.fire({ ...base, event: "helper.end" });
      } catch {
        /* a hook never fails the turn */
      }
    }
    stoppedNow();
    try {
      await opts.onTurnEnd?.(turn, paying ?? null);
    } catch {
      /* metering must never fail the turn */
    }
    if (stoppedNow()) return;
    if (turn.state === "completed") {
      failStreak.delete(`${st.thread.id}|${item.agentId}`);
      const says = reply !== "" || mentions.length > 0;
      together(() => {
        if (!says) markDone(); // no words: what it has to show (cards) is saved by who hears this event
        // only a person's own request counts as their work: the message it answers is theirs (also after a yes on a card), never a check-in, a routine, a helper or another agent
        const askedId = item.messageId ?? item.ask;
        const author = askedId === undefined || askedId === null ? undefined : findMessage(st, askedId)?.author;
        const theirs = !item.routine && st.thread.kind !== "helper" && author?.kind === "person" && author.id === asker;
        const steps = theirs ? [...toolLog.list(didKey(turn.id)), ...toolLog.list(turn.id)] : [];
        const did = didOf(steps);
        // kept so the person can say "keep this" afterwards (jobs.ts). Never a reason for the turn to fail
        if (steps.length > 0)
          try {
            keepJob(toolLog, jobKey(st.thread.id, turn.agentId, asker), { threadId: st.thread.id, turnId: turn.id, asked: findMessage(st, askedId ?? null)?.body ?? "" }, steps);
          } catch (e) {
            opts.log?.("the steps of a finished job could not be kept", { turnId: turn.id, error: e instanceof Error ? e.message : String(e) });
          }
        emit({ type: "turn.completed", threadId: st.thread.id, turnId: turn.id, agentId: turn.agentId, ...(did.length > 0 ? { did } : {}) });
      });
    } else if (turn.state === "cancelled")
      emit({
        type: "turn.cancelled",
        threadId: st.thread.id,
        turnId: turn.id,
        agentId: turn.agentId,
        ...(run.why ? { reason: run.why } : {}),
        ...(run.why === "stop" ? { stoppedSince: turn.startedAt } : {}),
        ...((): { stoppedBy?: StoppedBy } => {
          const who =
            run.by ??
            (run.why !== undefined && SYSTEM_WHY.has(run.why) ? { id: "system", kind: "system" as const } : undefined);
          return who ? { stoppedBy: who } : {};
        })(),
      });
    else {
      const code = turn.error?.code ?? "engine_error";
      const pk = `${st.thread.id}|${item.agentId}`;
      const streak = failStreak.get(pk);
      // no model set for the chat is not the agent failing: the person picks one, and nothing is held back meanwhile (the chat says how on every turn)
      // nor is work that waits for a full account: it is not tried for every message, and nothing folds into it
      // the same for a missing license: counted, the third refusal would hold the chat, and the retry that a new code starts would be folded away unanswered
      // nor is work whose person is not known or not in the chat any more: held back, work of the others would be folded away with it
      const counts = code !== "no_asker" && code !== "asker_out" && code !== "engine.no_model" && code !== "engine.policy_model" && code !== "engine.license" && code !== "engine.no_license" && code !== "no_account" && code !== "engine.no_account" && code !== "engine.spend_limit" && code !== "engine.folder_unopened" && turn.waits === undefined && !onlyWaited();
      const n = !counts ? 0 : streak?.code === code ? streak.n + 1 : 1;
      if (counts) failStreak.set(pk, { code, n });
      if (PARK_CODES.has(code) || n >= STREAK_PARK)
        lockedPark.set(pk, {
          threadId: st.thread.id,
          agentId: item.agentId,
          asker,
          messageId: item.messageId,
          from: item.from,
          since: now(),
          code,
          qseq: item.qseq,
          ...(turn.error?.taskId !== undefined ? { taskId: turn.error.taskId } : {}),
          ...(turn.error?.message ? { message: turn.error.message.slice(0, 300) } : {}),
          repeat: !PARK_CODES.has(code),
        });
      emit({
        type: "turn.failed",
        threadId: st.thread.id,
        turnId: turn.id,
        agentId: turn.agentId,
        code: turn.error?.code ?? "engine_error",
        ...(paying
          ? {
              account: {
                ref: paying.ref,
                driver: paying.driver,
                kind: paying.kind,
                ...(paying.name ? { name: paying.name } : {}),
                ...(paying.providerId ? { providerId: paying.providerId } : {}),
              },
            }
          : {}),
        ...(turn.error?.message ? { message: turn.error.message.slice(0, 300) } : {}),
        ...(failResetsAt !== undefined && PLAN_FULL.has(turn.error?.code ?? "")
          ? { resetsAt: failResetsAt }
          : {}),
        ...(turn.waits === undefined ? {} : { waits: turn.waits }),
        ...(toldBefore ? { quiet: true } : {}),
        ...(turn.error?.refused ? { refused: true as const } : {}),
      });
    }
    // The agent's answer is a message like any other: it can @mention the next agent, which counts a hop.
    // a turn that was stopped by a hook and then said nothing says what happened itself, so the stop is never the last thing in the chat
    if (turn.state === "completed" && reply === "" && mentions.length === 0 && opts.hooks?.stoppedSince) {
      const why = opts.hooks.stoppedSince(st.thread.id, turn.startedAt);
      if (why) reply = `I did not do that. A hook stopped it: ${why}`;
    }
    if (turn.state === "completed" && (reply !== "" || mentions.length > 0)) {
      // the answer is checked against everyone who reads the chat before it is stored and posted: the stored copy is what other agents read next, so it never holds what was withheld
      // a tool is named to the model as mcp__<server>__<tool>; if the model says that name, the person reads plain words (the rules ask it not to, this is what is left when it does)
      reply = plainToolWords(reply);
      let body = reply;
      let said = mentions;
      if (opts.screenAnswer && reply !== "") {
        const s = await opts
          .screenAnswer({ threadId: st.thread.id, turnId: turn.id, agentId: turn.agentId, asker: turn.asker, reply })
          .catch(() => ({ body: ANSWER_HELD, withheld: true }));
        body = s.body;
        // a withheld answer is addressed to its asker, so no agent answers the line that replaces it
        if (s.withheld) said = turn.asker.startsWith("usr_") ? [{ kind: "person", id: turn.asker }] : [];
      }
      // it speaks for the person this turn ran for, so an agent it @mentions runs for them too (the original asker of the chain), never for the chat's starter
      answering = item.qseq;
      try {
        ingest(
          st,
          {
            threadId: st.thread.id,
            author: { kind: "agent", id: turn.agentId },
            mentions: said,
            depth: started ? nextDepth(started) : 0,
            body,
            ...(turn.asker !== "" ? { asker: turn.asker } : {}),
            ...(began ? { began } : {}),
          },
          false,
          markDone,
        );
      } finally {
        answering = undefined;
      }
    }
  }

  async function runTool(
    fn: ToolRunner | undefined,
    call: { id: string; name: string; input: unknown },
    ctx: ToolContext,
  ): Promise<ToolRunResult> {
    if (!fn) return { ok: false, content: { code: "no_tools", message: "this engine has no tool runner" } };
    const kept = scrubInput(call.input);
    const entry = (
      state: "started" | "done" | "failed" | "held",
      more: { summary?: string; endedAt?: number } = {},
    ): boolean => {
      if (!opts.toolSafety) return true;
      try {
        toolLog.put({
          threadId: ctx.threadId,
          turnId: ctx.turnId,
          callId: call.id,
          name: call.name,
          input: kept.value,
          ...(kept.changed ? { scrubbed: true } : {}),
          ...(callKey === undefined ? {} : { callKey }),
          safety: opts.toolSafety(call.name),
          state,
          at: begun,
          ...more,
        });
        return true;
      } catch (e) {
        opts.log?.("a tool call could not be written to the journal", {
          turnId: ctx.turnId,
          error: e instanceof Error ? e.message : String(e),
        });
        return false;
      }
    };
    const begun = now();
    // the call's name for the server: the one it had before a restart when it is being asked again, else the next in this turn
    const callKey = ctx.callKey ?? (opts.toolSafety ? `j${keySeq.get(ctx.turnId) ?? 0}:${call.id}` : undefined);
    if (callKey !== undefined && ctx.callKey === undefined) keySeq.set(ctx.turnId, (keySeq.get(ctx.turnId) ?? 0) + 1);
    if (keySeq.size > 500) keySeq.delete(keySeq.keys().next().value as string);
    ctx = callKey === undefined ? ctx : { ...ctx, callKey };
    // journal first, then act: a call that may change something is not made unless it is on record as started, or a resumed turn could not know it went out and might send it again
    if (!entry("started") && opts.toolSafety!(call.name) !== "read")
      return {
        ok: false,
        content: {
          code: "journal_failed",
          message: "That could not be started just now: nothing was done. Try it again.",
        },
      };
    // An error that comes while the server stops says nothing about the step: what it needed was closed under it, and its work may be saved. It stays on record as started, so the next start asks it again under
    // the same key, or leaves it to a person (planResume).
    const cut = (): boolean => opts.stopping?.() === true;
    try {
      const r = await fn(call, ctx);
      if (r.held || r.ok || !cut())
        entry(r.held ? "held" : r.ok ? "done" : "failed", {
          summary: mayBeDone(r.content) ? MAY_BE_DONE : summaryOf(scrubInput(r.content).value),
          endedAt: now(),
        });
      if (opts.takeNotes && !r.held) {
        try {
          const got = await opts.takeNotes({ threadId: ctx.threadId, turnId: ctx.turnId, agentId: ctx.agentId });
          if (got.length > 0) noted.set(ctx.turnId, [...(noted.get(ctx.turnId) ?? []), ...got]);
        } catch {
          /* no news is not a failure */
        }
      }
      return r;
    } catch (e) {
      if (!cut()) entry("failed", { summary: "the tool failed", endedAt: now() });
      return {
        ok: false,
        content: { code: "tool_error", message: e instanceof Error ? e.message : "the tool failed" },
      };
    }
  }

  return {
    openThread(thread) {
      if (threads.has(thread.id)) throw new RangeError(`thread ${thread.id} is already open`);
      if (thread.agents.filter((a) => a.mode === "lead").length > 1)
        throw new RangeError("a thread has at most one lead");
      threads.set(thread.id, {
        thread: { ...thread, agents: thread.agents.map((a) => ({ ...a })) },
        messages: messages.recent(thread.id, historyWindow),
        running: new Map(),
        worker: null,
        active: false,
        starting: new Map(),
        inflight: new Set(),
        launched: new Set(),
        nudge: null,
      });
    },
    beforeAct,
    receive: (msg, o) => ingest(need(msg.threadId), msg, o?.interrupt === true),
    wakeHeld(threadId, messageId) {
      const a = heldArgs.get(messageId);
      if (!a) return null;
      heldArgs.delete(messageId);
      const st = need(threadId);
      const msg = findMessage(st, messageId);
      return msg
        ? lineUp(st, () => dispatch(st, msg, false, a.replyToPerson, a.job, a.asker, a.poke, a.minutes, a.about, a.began))
        : null;
    },
    wake(threadId, agentId, o) {
      const st = need(threadId);
      const held = brake(queue.list(threadId), agentId, o.about, now());
      const answered = o.answers ? (waits.get(o.answers) ?? undefined) : undefined;
      const item = enqueue(st, {
        kind: "wake",
        about: o.about,
        agentId,
        from: o.from,
        messageId: null,
        priority: 0,
        routine: o.routine === true,
        ...(o.ownClock ? { ownClock: true } : {}),
        ask: answered && beganWith(threadId, (r) => r.turnId === answered.turnId),
        after: answered ? rowsOf(threadId, answered.turnId) : o.after,
        word: o.word,
      });
      if (held.run !== "now") {
        const on = opts.brake === "on";
        if (on && held.run === "stop") queue.setState(threadId, item.qseq, "cancelled", "brake");
        else if (on && held.run === "after") queue.hold(threadId, item.qseq, now() + held.ms);
        emit({ type: "wake.braked", threadId, agentId, qseq: item.qseq, about: o.about, from: item.from, ...held, applied: on });
      }
      sweepPendingCause(threadId);
      if (o.answers) pendingCause.set(`${threadId}|${item.qseq}`, waits.get(o.answers)?.cause ?? "resume");
      kick(st);
      return item.qseq;
    },
    async stop(threadId, o) {
      const st = need(threadId);
      const only = o?.agentId;
      // a Stop that may reach only the turns one person asked for (a guest's): every kind of turn is filtered by who asked it
      const by = o?.askedBy;
      const mineOnly = (who: string | undefined): boolean => by === undefined || who === by;
      // pressed in the moment between the queue and the run (the account is being read): mark that turn, so it ends cancelled as it starts. The press answers at once (lead, 12 Nov: a Stop under load)
      const early: Starting[] = [...st.starting.values()].filter(
        (x) => !st.running.has(x.agentId) && (only === undefined || x.agentId === only) && mineOnly(x.from),
      );
      for (const x of early) {
        x.stop = o?.reason ?? "stop";
        if (o?.by) x.by = o.by;
        // kept in the queue too, not only in memory, before the press answers: a restart before this turn starts must not hand it out again (recover requeues rows still marked running;
        // review F3). Stopping, not cancelled: the next host closes it as cancelled and says so in the chat once (recover).
        markStopping(threadId, x.qseq, x.stop);
      }
      const everything = o?.clearQueue === true;
      // one agent's Stop stops that agent's turn only; without an agent it stops every turn of the chat (agents asked together run together)
      const hit = [...st.running.values()].filter(
        (r) => !r.cancelled && (only === undefined || r.agentId === only) && mineOnly(r.asker),
      );
      let dropped: QueueItem[] = [];
      const itsQueue = only !== undefined && o?.keepQueued !== true;
      if (by !== undefined) {
        if (everything || itsQueue)
          for (const r of queue.list(threadId))
            if (r.state === "queued" && r.from === by && (only === undefined || r.agentId === only)) {
              queue.setState(threadId, r.qseq, "cancelled");
              dropped.push({ ...r, state: "cancelled" });
            }
      } else
        dropped = everything
          ? queue.cancelQueued(threadId)
          : itsQueue
            ? queue.cancelQueued(threadId, only)
            : [];
      // work that waits for a full account looks stopped or running to the person, never queued: every Stop ends it, and the next turn is told so
      const seen = new Set<number>();
      for (const r of [...dropped, ...queue.list(threadId)]) {
        if (seen.has(r.qseq)) continue;
        seen.add(r.qseq);
        if (r.heldUntil === undefined || (only !== undefined && r.agentId !== only) || !mineOnly(r.from)) continue;
        const already = dropped.some((d) => d.qseq === r.qseq);
        if (r.state !== "queued" && !already) continue;
        queue.setState(threadId, r.qseq, "cancelled", o?.reason ?? "stop");
        const w = waits.forWake(threadId, r.qseq);
        if (w) waits.remove(w.taskId);
        tellHeldEnd(st, r, o?.reason ?? "stop", o?.by);
        if (!already) dropped.push({ ...r, state: "cancelled" });
      }
      const stopped = hit.map((r) => ({ turnId: r.turnId, agentId: r.agentId }));
      const released: StopResult["released"] = [];
      // the chat's own Stop names no agent: a person who presses it also means the answers that wait for a yes
      if (everything || only !== undefined || o?.by !== undefined) {
        for (const w of waits.open(threadId)) {
          if (only !== undefined && w.agentId !== only) continue;
          if (!mineOnly(w.asker)) continue;
          // a person's Stop is pressed (by is set): the card goes back with the turn. An update or a move ends the wait and leaves the card
          letGo(st, w, o?.reason ?? "stop", o?.by, o?.by !== undefined);
          released.push({ turnId: w.turnId, agentId: w.agentId, taskId: w.taskId });
        }
      }
      await Promise.all(hit.map((r) => cancelRunning(st, r, o?.reason ?? "stop", o?.by)));
      return { stopped, released, dropped, ...(early.length > 0 ? { starting: early.length } : {}) };
    },
    stopParked(threadId, turnId, reason) {
      const st = need(threadId);
      const w = waits.open(threadId).find((x) => x.turnId === turnId && x.resolution === null);
      if (!w) return false;
      letGo(st, w, reason, undefined, true);
      return true;
    },
    dropQueued(threadId, messageId) {
      need(threadId);
      return dropRows(threadId, messageId);
    },
    droppedUnread(threadId, messageId) {
      need(threadId);
      const rows = queue.list(threadId).filter((r) => r.messageId === messageId);
      // a row a Stop ended carries its reason; one dropped unrun has none
      return rows.length > 0 && rows.every((r) => r.state === "cancelled" && r.stopReason === undefined);
    },
    async stopTurn(threadId, qseq, reason = "stop", by) {
      const st = need(threadId);
      const run = [...st.running.values()].find((r) => r.qseq === qseq);
      if (run) {
        if (run.cancelled) return "running";
        await cancelRunning(st, run, reason, by);
        return "running";
      }
      const early = [...st.starting.values()].find((x) => x.qseq === qseq && !st.running.has(x.agentId));
      if (early) {
        early.stop = reason;
        if (by) early.by = by;
        markStopping(threadId, qseq, reason);
        return "starting";
      }
      const row = queue.list(threadId).find((r) => r.qseq === qseq);
      if (row?.state === "queued") {
        queue.setState(threadId, qseq, "cancelled");
        tellHeldEnd(st, row, reason, by);
        return "queued";
      }
      return null;
    },
    readsNext(threadId, messageId) {
      const reads = (r: QueueItem): boolean => r.messageId === messageId && !notDue(r) && !goesOn(r);
      return [...need(threadId).running.values()]
        .filter((r) => !r.cancelled && !r.home && queue.steerable(threadId, r.agentId).some(reads))
        .map((r) => r.agentId);
    },
    async interrupt(threadId, messageId, by, askedBy, onlyAgent) {
      const st = need(threadId);
      let live = [...st.running.values()].filter(
        (r) =>
          !r.cancelled &&
          (askedBy === undefined || r.asker === askedBy) &&
          (onlyAgent === undefined || r.agentId === onlyAgent),
      );
      if (messageId === undefined) {
        // no message: stop and send nothing cancels every turn that runs
        await Promise.all(live.map((r) => cancelRunning(st, r, "interrupt", by)));
        return { cancelled: live.map((r) => ({ turnId: r.turnId, agentId: r.agentId })), queued: false, qseqs: [] };
      }
      const msg = findMessage(st, messageId);
      if (!msg || msg.threadId !== threadId) throw new RangeError(`no message ${messageId} in thread ${threadId}`);
      const rows = queue.list(threadId);
      const its = rows.filter((r) => r.messageId === messageId);
      // a message folded into another row is where that row is
      const where = (r: QueueItem): QueueItem["state"] =>
        (r.state === "consumed" ? rows.find((x) => x.qseq === r.into)?.state : undefined) ?? r.state;
      const agentsAt = (state: QueueItem["state"]): Set<string> =>
        new Set(its.filter((r) => where(r) === state).map((r) => r.agentId));
      let waitsFor = agentsAt("queued");
      // taken back unread (Edit): the newest row of an agent is cancelled with no reason. A row a Stop ended has one
      const takenBack = its.some(
        (r) =>
          r.state === "cancelled" &&
          r.stopReason === undefined &&
          !its.some((x) => x.agentId === r.agentId && x.qseq > r.qseq),
      );
      // a message that was stopped before it was answered goes to its own agents again
      if (waitsFor.size === 0 && !takenBack && its.every((r) => where(r) === "cancelled"))
        waitsFor = agentsAt("cancelled");
      // taken back, or pressed too late: an agent is about to read it, reads it, or has answered, so there is nobody to cut and nothing to send again
      if (its.length > 0 && waitsFor.size === 0) return { cancelled: [], queued: false, qseqs: [] };
      if (waitsFor.size > 0) live = live.filter((r) => waitsFor.has(r.agentId));
      dropRows(threadId, messageId); // a message that is already waiting in the queue goes first, not twice
      if (waitsFor.size > 0) st.waitsFor = waitsFor;
      if (askedBy !== undefined) st.reach = askedBy;
      if (onlyAgent !== undefined) st.reachAgent = onlyAgent;
      let r: ReceiveResult;
      try {
        r = lineUp(st, () => dispatch(st, msg, true));
      } finally {
        delete st.reach;
        delete st.reachAgent;
        delete st.waitsFor;
      }
      if (by) for (const x of live) x.by = by; // the app knows a guest from a member; the engine only knows a person
      return {
        cancelled: live.map((x) => ({ turnId: x.turnId, agentId: x.agentId })),
        queued: r.qseqs.length > 0,
        qseqs: r.qseqs,
      };
    },
    resume(taskId, outcome) {
      // a turn whose own AI key was held for approval is parked as a failure, not on a tool call: an approval runs it again (the message it was answering), a refusal leaves it as it failed
      const keyHeld = [...lockedPark].find(([, x]) => x.taskId === taskId && x.code === "engine.key_held");
      if (keyHeld && !waits.get(taskId)) {
        lockedPark.delete(keyHeld[0]);
        return outcome.approved ? unpark(keyHeld[1]) : null;
      }
      const w = waits.get(taskId);
      if (!w || w.resolution) return null;
      const st = threads.get(w.threadId);
      if (!st) return null; // the thread is not open on this host; the host that holds it resumes
      const result: ToolResult =
        outcome.result ??
        (outcome.approved
          ? { ok: true, content: { approved: true } }
          : { ok: false, content: { code: "denied", message: "A person did not approve this." } });
      const item = enqueue(st, {
        kind: "wake",
        agentId: w.agentId,
        from: w.asker,
        messageId: null,
        priority: 0,
        routine: false,
        ask: beganWith(w.threadId, (r) => r.turnId === w.turnId),
        after: rowsOf(w.threadId, w.turnId),
      });
      if (!waits.resolve(taskId, { approved: outcome.approved, result }, item.qseq)) {
        queue.setState(w.threadId, item.qseq, "cancelled");
        return null;
      }
      emit({ type: "wake.queued", threadId: w.threadId, turnId: w.turnId, qseq: item.qseq });
      kick(st);
      return item.qseq;
    },
    release(blockId) {
      const w = waits.get(blockId);
      if (!w) {
        answeredEarly.add(blockId);
        if (answeredEarly.size > KEEP_EARLY) for (const oldest of answeredEarly) { answeredEarly.delete(oldest); break; }
        return false;
      }
      if (!waits.resolve(blockId, ANSWERED, NO_WAKE)) return false;
      endParked(w.turnId);
      return true;
    },
    pendingWakeCauses: () => pendingCause.size,
    waiting: (threadId) =>
      waits
        .open(threadId)
        .filter((w) => w.resolution === null)
        .map((w) => ({ turnId: w.turnId, agentId: w.agentId, taskId: w.taskId })),
    setStarter(threadId, starter) {
      need(threadId).thread.starter = starter;
    },
    unhide(threadId, afterSeq, upToSeq) {
      const st = threads.get(threadId);
      if (!st?.hidden) return;
      st.hidden = st.hidden.filter((h) => !(h.afterSeq === afterSeq && h.upToSeq === upToSeq));
    },
    hide(threadId, afterSeq, upToSeq) {
      const st = threads.get(threadId);
      if (!st) return;
      (st.hidden ??= []).push({ afterSeq, upToSeq });
    },
    engage(threadId, agent) {
      const st = need(threadId);
      if (st.thread.agents.some((a) => a.id === agent.id)) return;
      st.thread.agents = [
        ...st.thread.agents,
        { ...agent, mode: st.thread.agents.some((a) => a.mode === "lead") ? "listen" : agent.mode },
      ];
    },
    setMode(threadId, agentId, mode) {
      const st = need(threadId);
      st.thread.agents = withMode(st.thread.agents, agentId, mode);
    },
    setAgent(threadId, agentId, patch) {
      const st = need(threadId);
      if (!st.thread.agents.some((a) => a.id === agentId)) throw new RangeError(`no agent ${agentId} in this thread`);
      st.thread.agents = st.thread.agents.map((a) => {
        if (a.id !== agentId) return a;
        const { accountRef: oldRef, model: oldModel, effort: oldEffort, ...rest } = a;
        const accountRef = patch.accountRef === undefined ? oldRef : (patch.accountRef ?? undefined);
        const model = patch.model === undefined ? oldModel : (patch.model ?? undefined);
        const effort = patch.effort === undefined ? oldEffort : (patch.effort ?? undefined);
        return {
          ...rest,
          ...(model === undefined ? {} : { model }),
          ...(accountRef === undefined ? {} : { accountRef }),
          ...(effort === undefined ? {} : { effort }),
        };
      });
    },
    setSettings(threadId, agentId, x) {
      const st = need(threadId);
      st.thread.agents = st.thread.agents.map((a) => {
        if (a.id !== agentId) return a;
        const { quiet: _q, when: _w, topics: _t, hoursFrom: _f, hoursTo: _o, style: _s, ...rest } = a;
        return {
          ...rest,
          ...(x.quiet === true ? { quiet: true } : {}),
          ...(x.when !== undefined && x.when !== "always" ? { when: x.when } : {}),
          ...(x.topics ? { topics: x.topics } : {}),
          ...(x.hoursFrom ? { hoursFrom: x.hoursFrom } : {}),
          ...(x.hoursTo ? { hoursTo: x.hoursTo } : {}),
          ...(x.style ? { style: x.style } : {}),
        };
      });
    },
    agents: (threadId) => need(threadId).thread.agents.map((a) => ({ ...a })),
    preview(threadId, draft) {
      const st = need(threadId);
      return preview(st.thread.agents, draft.author, draft.mentions ?? [], draft.depth, opts.policy);
    },
    recover(threadId) {
      const st = need(threadId);
      // Someone still holds it and is beating: any live lease, with one exception. A lease of an EARLIER BOOT of this same host (holder = family + another boot id) is the leftover of the run that died under the
      // turn, but a process that is slow to exit, paused, or still draining may be alive and beating it, and two processes would then answer the same message. So it is taken over only after it has gone two
      // heartbeats with no renewal: the first look records when it expires, a later look sees it unmoved for 2 * HEARTBEAT_MS and a margin (a live holder renews every HEARTBEAT_MS, moving it; a busy one may be
      // 3.6 s late, as the CI box was on 20 Nov, and still misses at most one beat), and the takeover is a
      // compare-and-set, so the old holder's next renew answers false and its turn ends lease_lost instead of carrying on beside ours. Another holder's lease, and a thread this engine runs, still hold recovery off.
      // This assumes one live process per boot id; two processes on one Space are told apart by their boot ids, never by the family.
      const held = leases.get(threadId, now());
      if (!held) unmoved.delete(threadId); // expired, released or never held: nothing to remember
      // this server runs it itself and its hold ran out in a sleep: that work goes on. If another server had the chat, it did the work, and what runs here stops.
      if (!held && st.inflight.size > 0) {
        stillOurs(st);
        return false;
      }
      if (held) {
        const earlierBoot =
          opts.family !== undefined &&
          held.holder !== opts.holder &&
          held.holder.startsWith(`${opts.family}:`) &&
          !st.active &&
          st.inflight.size === 0 &&
          st.running.size === 0;
        if (!earlierBoot) {
          unmoved.delete(threadId);
          return false;
        }
        const seen = unmoved.get(threadId);
        if (!seen || seen.holder !== held.holder || seen.expiresAt !== held.expiresAt) {
          unmoved.set(threadId, { holder: held.holder, expiresAt: held.expiresAt, since: now() });
          return false;
        }
        if (now() - seen.since < 2 * HEARTBEAT_MS + 1_000) return false;
        if (!leases.takeOver(threadId, opts.holder, held.holder, now())) return false;
        unmoved.delete(threadId);
      }
      // A turn the person stopped whose host died before it ended: closed as cancelled, and the chat says so once. It never runs again.
      for (const row of queue.list(threadId).filter((r) => r.state === "stopping")) {
        queue.setState(threadId, row.qseq, "cancelled");
        emit({
          type: "turn.cancelled",
          threadId,
          turnId: opts.lostTurn?.(row) ?? `lost:${threadId}:${row.qseq}`,
          agentId: row.agentId,
          reason: row.stopReason ?? "stop",
          asker: row.from.startsWith("usr_") ? row.from : st.thread.starter,
          qseq: row.qseq,
        });
      }
      const dead = queue.running(threadId);
      // An answer and the end of its row are saved in one step, so a row that still runs has no answer. A later message of the agent is not one: it may be its answer to the message before, or a word
      // on the way.
      for (const row of dead) {
        // for words typed on Home nothing was done yet, whatever was read: it runs again, and nobody need hear of it
        if (isHome(row.about)) {
          againFromHome(threadId, row);
          continue;
        }
        // Nothing left the model yet: the turn is safe to run again and a person need not hear about it. A wake may carry an answer that was used up when it started, so it cannot run again by itself; a
        // routine's wake and one that goes on with an open step (modules/engine/keep-on.ts) never carry one, and their instruction is kept until the row is over (modules/engine/held-notes.ts).
        if (row.touched !== true && (row.kind !== "wake" || carriesNoAnswer(row))) {
          queue.setState(threadId, row.qseq, "queued");
          continue;
        }
        // It had called tools. Its journal says whether every call is accounted for (finished, or safe to ask again): then it is resumed as a turn of its own, told what was done. Otherwise a call may have gone out and
        // nobody can say, and the turn ends host_lost for a person to decide.
        const lostId = opts.lostTurn?.(row) ?? `lost:${threadId}:${row.qseq}`;
        const plan = opts.toolSafety && (row.kind === "message" || carriesNoAnswer(row)) ? planResume(toolLog.list(lostId)) : undefined;
        if (plan?.resumable) {
          resumes.set(rowKey(threadId, row.qseq), { ...plan, turnId: lostId });
          queue.setState(threadId, row.qseq, "queued");
        } else {
          keepUntold(row, lostId);
          queue.setState(threadId, row.qseq, "done");
        }
        emit({
          type: "turn.failed",
          threadId,
          turnId: lostId,
          agentId: row.agentId,
          code: plan?.resumable ? "host_resumed" : "host_lost",
          qseq: row.qseq,
          asker: row.from.startsWith("usr_") ? row.from : st.thread.starter,
        });
      }
      kick(st);
      return true;
    },
    pause(threadId, o) {
      const st = need(threadId);
      let n = 0;
      for (const run of st.running.values()) {
        if (run.cancelled || run.pausing !== undefined || run.cli === true) continue; // a command-line engine's turn is not paused here: see cliRunning
        if (o.agentId !== undefined && run.agentId !== o.agentId) continue;
        run.pausing = o.reason;
        n += 1;
      }
      return n;
    },
    resumePaused(threadId, o) {
      const st = need(threadId);
      let resumed = 0;
      let lost = 0;
      for (const row of queue.list(threadId).filter((r) => r.state === "paused")) {
        if (o?.agentId !== undefined && row.agentId !== o.agentId) continue;
        if (o?.qseq !== undefined && row.qseq !== o.qseq) continue;
        if (isHome(row.about)) {
          againFromHome(threadId, row);
          resumed += 1;
          continue;
        }
        const turnId = opts.lostTurn?.(row) ?? `lost:${threadId}:${row.qseq}`;
        const plan = opts.toolSafety ? planResume(toolLog.list(turnId)) : undefined;
        if (plan?.resumable || (opts.toolSafety && toolLog.list(turnId).length === 0 && row.touched !== true)) {
          resumes.set(rowKey(threadId, row.qseq), {
            ...(plan ?? { resumable: true, done: [], replay: [] }),
            turnId,
            paused: "a limit was reached",
          });
          queue.setState(threadId, row.qseq, "queued");
          resumed += 1;
        } else {
          keepUntold(row, turnId);
          queue.setState(threadId, row.qseq, "done");
          lost += 1;
          emit({
            type: "turn.failed",
            threadId,
            turnId,
            agentId: row.agentId,
            code: "host_lost",
            qseq: row.qseq,
            asker: row.from.startsWith("usr_") ? row.from : st.thread.starter,
          });
        }
      }
      if (resumed > 0) kick(st);
      return { resumed, lost };
    },
    paused: (threadId) => queue.list(threadId).filter((r) => r.state === "paused"),
    carryOn(threadId, qseq) {
      const st = need(threadId);
      const rows = queue.list(threadId);
      const stopped = rows.find((r) => r.qseq === qseq);
      if (stopped?.stopReason !== "brake" || !stopped.about) return null;
      const alike = rows.filter((r) => r.agentId === stopped.agentId && r.about === stopped.about && r.qseq >= qseq);
      if (alike.some((r) => r.stopReason === "carried")) return null;
      const last = alike.at(-1)!;
      queue.setState(threadId, last.qseq, last.state, "carried");
      const item = enqueue(st, { kind: "wake", about: stopped.about, agentId: stopped.agentId, from: stopped.from, messageId: null, priority: 0, routine: stopped.routine, ...(stopped.ownClock ? { ownClock: true } : {}), ask: stopped.ask, after: [stopped.qseq] });
      kick(st);
      return item.qseq;
    },
    pauseCli(threadId, o) {
      const st = need(threadId);
      let n = 0;
      for (const run of st.running.values()) {
        if (run.cli !== true || run.cancelled || run.agentId !== o.agentId) continue;
        run.pausing = o.reason;
        void cancelRunning(st, run, "paused");
        n += 1;
      }
      return n;
    },
    cliRunning: (threadId, o) =>
      [...need(threadId).running.values()]
        .filter((r) => r.cli === true && !r.cancelled && (o?.agentId === undefined || r.agentId === o.agentId))
        .map((r) => r.agentId),
    releaseHeld(threadId, who) {
      const st = need(threadId);
      const n = releaseRows(threadId, {
        ...(who?.agentId === undefined ? {} : { agentIds: [who.agentId] }),
        ...(who?.from === undefined ? {} : { from: who.from }),
      });
      if (n > 0) kick(st);
      return n;
    },
    kick(threadId) {
      kick(need(threadId));
    },
    async idle(threadId) {
      const st = need(threadId);
      while (st.active && st.worker) await st.worker;
    },
    events: (threadId) => (threadId === undefined ? journal.slice() : journal.filter((e) => e.threadId === threadId)),
    subscribe(fn) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    personTries(threadId, agentId) {
      const key = `${threadId}|${agentId}`;
      if (lockedPark.get(key)?.repeat) lockedPark.delete(key);
    },
    parkedLocked: () =>
      [...lockedPark.values()]
        .filter((x) => x.code === "engine.vault_locked")
        .map((x) => ({ threadId: x.threadId, agentId: x.agentId, asker: x.asker, messageId: x.messageId })),
    resumeLocked(asker, code) {
      let n = 0;
      for (const [key, x] of [...lockedPark]) {
        if (asker !== undefined && x.asker !== asker) continue;
        if (code !== undefined && x.code !== code) continue;
        lockedPark.delete(key);
        if (unpark(x) !== null) n++;
      }
      return n;
    },
    parkedOn: (taskId) => [...lockedPark.values()].some((x) => x.taskId === taskId),
    turns: (threadId) => (threadId === undefined ? turnRows.slice() : turnRows.filter((t) => t.threadId === threadId)),
    spend: () => spendRows.slice(),
    messages: (threadId) => need(threadId).messages.slice(),
    queue: (threadId) => queue.list(threadId),
    reloadMessages(threadId) {
      const st = threads.get(threadId);
      if (st) st.messages = messages.recent(threadId, historyWindow);
    },
    forgetMessage(threadId, messageId, body) {
      const st = threads.get(threadId);
      const i = st ? st.messages.findIndex((m) => m.id === messageId) : -1;
      if (!st || i < 0) return;
      if (body === undefined) st.messages.splice(i, 1);
      else st.messages[i] = { ...st.messages[i]!, body };
    },
  };
}

// ---- what a reply's Details shows (chat.reply_details): the tool calls, the account and the provider's counts of one turn

const MAX_TRACES = 200;
const DETAIL_KEYS = [
  "file_path",
  "path",
  "pattern",
  "query",
  "url",
  "command",
  "skill",
  "description",
  "title",
  "name",
] as const;

/** A short, plain summary of what a call was asked to do: the first telling field of its input, cut to one line. Who may read it is decided when it is read. */
function detailOf(input: unknown): { detail?: string; mark?: string } {
  if (typeof input !== "object" || input === null) return {};
  const mark = shortHash(canonical(input));
  const o = input as Record<string, unknown>;
  for (const k of DETAIL_KEYS) {
    const v = o[k];
    if (typeof v === "string" && v.trim() !== "") return { mark, detail: v.replace(/\s+/g, " ").trim().slice(0, 160) };
  }
  return { mark };
}

function traceTool(info: TurnInfo, t: ToolTrace): ToolTrace | null {
  if (info.tools.length >= MAX_TRACES) return null;
  info.tools.push(t);
  return t;
}

/** An engine that runs its own tools reports them as blocks: a call, what it touches, then its result. */
function noteBlock(info: TurnInfo, kind: string, payload: unknown, at: number): void {
  const p = (typeof payload === "object" && payload !== null ? payload : {}) as {
    id?: unknown;
    name?: unknown;
    detail?: unknown;
    ok?: unknown;
    parent?: unknown;
    mark?: unknown;
  };
  const id = typeof p.id === "string" ? p.id : "";
  if (id === "") return;
  if (typeof p.parent === "string" && p.parent !== "") return; // a subagent's own call is not a step of this turn's trail
  const known = info.tools.find((t) => t.id === id);
  if (kind === "tool_call") {
    if (!known) traceTool(info, { id, name: typeof p.name === "string" ? p.name : "", startedAt: at });
  } else if (kind === "tool_input") {
    if (known && typeof p.detail === "string" && p.detail !== "") known.detail = p.detail.slice(0, 160);
  } else if (kind === "tool_result") {
    if (known) {
      known.endedAt = at;
      known.ok = p.ok !== false;
      if (typeof p.mark === "string") known.mark = p.mark;
    }
  }
}

/** At the end of a turn: the account that paid last, and the provider's dollar figure only when every call gave one. */
function settleInfo(info: TurnInfo, paying: ResolvedAccount | null, usages: number, priced: number): void {
  if (paying)
    info.paid = payLine({
      ...(paying.name ? { name: paying.name } : {}),
      ...(paying.via ? { via: paying.via } : {}),
      kind: paying.kind,
      ...(paying.shared ? { shared: true } : {}),
      ...(paying.spaceKey ? { spaceKey: true } : {}),
      ...(paying.fellBack ? { fellBack: true } : {}),
      ...(paying.cappedFrom ? { cappedFrom: paying.cappedFrom } : {}),
    });
  if (paying)
    info.account = {
      ref: paying.ref,
      driver: paying.driver,
      provider: paying.provider,
      kind: paying.kind,
      ...(paying.shared ? { shared: true } : {}),
      ...(paying.spaceKey ? { spaceKey: true } : {}),
    };
  if (usages === 0 || priced !== usages) delete info.costUsd;
}
