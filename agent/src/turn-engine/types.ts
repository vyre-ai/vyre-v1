// Turn engine rows and ports (ARCH 6.1, 6.2, 6.5). Held in memory here behind store interfaces; module engine persists the same columns.
// The session types mirror ARCH 6.6 (agent/src/driver.ts is lead-owned and not on main yet); when it lands, adapt `OpenSession` to it in one place.
import type { ContextParts } from "./context-parts.ts";
import type { RouteMention, RouteReason } from "../../../lib/route.ts";
import type { AccountKind, ResolveReason } from "../accounts/types.ts";
import type { TurnContext } from "./context.ts";

export type ThreadKind = "chat" | "channel" | "thread" | "ask" | "run" | "helper" | "console";
export type AgentMode = "lead" | "listen";
/** How much the agents of a chat may do alone (threads.set_mode): "ask" asks before it changes or sends anything, "auto" acts alone, "plan" only reads and plans. Anything that leaves Vyre is held for a yes in every mode. */
export type ChatMode = "ask" | "auto" | "plan" | "never";
export type Effort = "low" | "medium" | "high" | "max";
export type QueueKind = "message" | "interrupt" | "wake" | "handoff";
/** stopping: the person (or an interrupt) stopped this running or starting turn; written before the Stop answers, so a restart before the turn has ended closes it as cancelled instead of running it again */
export type QueueState = "queued" | "running" | "stopping" | "done" | "consumed" | "cancelled" | "paused";
export type TurnState = "running" | "waiting" | "completed" | "failed" | "cancelled";
export type AccountReason = "starter" | "steerer";
export type Placement = "host" | "device";

export interface Author {
  kind: "person" | "agent";
  id: string;
}

export interface EngineAgent {
  id: string;
  /** The agent that works a task, in the thread of that task with several agents: it answers what a person writes there without an @. An agent's own line (a reviewer's hand-off) never wakes it. */
  taskLead?: boolean;
  /** Display name for the "will reply" line. Falls back to the id. */
  name?: string;
  mode: AgentMode;
  /** Role line from agent.toml. Goes into the lead's context for listeners; never a reason to run inference. */
  role?: string;
  model?: string;
  /** How hard the model thinks for this agent in this chat; each driver maps it onto its own setting. */
  effort?: Effort;
  accountRef?: string;
  /** "Watches this channel": acts without an @mention, logged as a routine. */
  watching?: boolean;
  /** It runs outside Vyre: no turn runs for it here. A message for it goes to its queue instead (agent.outside_asked). */
  outside?: boolean;
  /** Listening: never answers, not even tagged. Only a poke makes it speak. */
  quiet?: boolean;
  /** When it answers a message nobody tagged it in (lib/route.ts mayAnswerUntagged). */
  when?: "always" | "topics" | "hours";
  topics?: string;
  hoursFrom?: string;
  hoursTo?: string;
  /** One line the turn is told about how long the reply is: "Keep replies short." or "Give full detail." Per agent, per chat. */
  style?: "short" | "full";
}

export interface OpenThread {
  id: string;
  /** A thread on the person's own task, note or goal (not a reply thread in a channel). */
  personal?: boolean;
  /** The people in the chat, when the host knows them: a person mentioned who is not among them is only talked about. */
  people?: string[];
  kind: ThreadKind;
  /** The person who started the thread. Background wake-ups run on their account. */
  starter: string;
  agents: EngineAgent[];
}

export interface IncomingMessage {
  threadId: string;
  author: Author;
  /** The person whose message this replies to: a reply to someone else's message is for them, not the lead. */
  replyToPerson?: string | undefined;
  /** A Job's own line, verified by chat.post, and the person the Job works for: it wakes the lead even when the lead wrote it, and that person pays for the turn. The author stays the agent: a Job's words never count as a person's. */
  job?: string | undefined;
  /**
   * An agent's message: the person it speaks for, the asker of the turn that wrote it (or chat.post's actingFor). A turn it sets off runs for that person, so a chain of @mentions keeps the
   * person whose message started it. An agent's message without one has no person behind it: a turn it would set off stops with no_asker instead of running as the chat's starter.
   */
  asker?: string | undefined;
  mentions?: readonly RouteMention[];
  /** Agent-to-agent hops since the last person message. Persons reset it to 0. */
  depth?: number;
  body?: string;
  /** The people in the chat as the host read them for this message, so a mention of anyone else is a reference. */
  people?: readonly string[];
  /** A person poked this agent: it answers now, Listening or not, from the last 12 messages, and the reply says who poked it. */
  poke?: { agentId: string; by: string } | undefined;
  /** Minutes since midnight where the speaker is, for agents set to answer only inside hours. */
  minutes?: number | undefined;
  /** Keep the message in the chat's record but wake nobody: a helper's result while the others still work (the lead answers once, after the last one). */
  hold?: boolean | undefined;
  /** An agent's answer: the message its work began with. It is read in that message's talk, and whoever it calls goes on there. */
  began?: { id: string; seq: number } | undefined;
  /** Words typed on Home, or the job they became (home-turn.ts). */
  about?: string | undefined;
}

export interface StoredMessage {
  id: string;
  threadId: string;
  threadSeq: number;
  /** An agent's answer: the threadSeq of the message its work began with. It places the answer in a talk (talkPlace), however late it came. */
  talkSeq?: number;
  author: Author;
  mentions: RouteMention[];
  depth: number;
  body: string;
}

/** Whose word a piece of work is, and what they began it with: their message, routine or goal. */
export interface Word {
  person: string;
  root: string;
  /** Words from outside may have had a hand in it (a bare yes after a mail, a routine a mail starts): each serious step is looked at first (gate.check). */
  look?: true;
}

export interface QueueItem {
  threadId: string;
  qseq: number;
  /** The turn this row started has called a tool: it may have acted on the world, so it is never run again without a person saying so. */
  touched?: boolean;
  /** why a Stop stopped this row (stop, interrupt, limit, left, moved), kept with "stopping" so the line after a restart says the right thing */
  stopReason?: string;
  kind: QueueKind;
  messageId: string | null;
  agentId: string;
  /** Principal whose act put this row in the queue. */
  from: string;
  priority: number;
  state: QueueState;
  enqueuedAt: number;
  routine: boolean;
  /** Arrived while a turn of the same agent was running: eligible for injection at the next step boundary. */
  steer: boolean;
  /** This message waited together with a newer one and is read in that row's turn: the qseq of that row. */
  into?: number;
  /** An account limit or a goal's budget stopped the turn of this row: it stays queued and does not start before this time (epoch ms). Kept once it starts, so the turn knows it goes on from an earlier try. */
  heldUntil?: number;
  /** The time the chat was last told it waits until. */
  toldUntil?: number;
  /** The turn that last started for this row. */
  turnId?: string;
  /** Whoever made this wake makes it again by its own clock, so it does not wait for a full account as well: it would run twice. */
  ownClock?: boolean;
  /** The one thing a wake is for (brake.ts). */
  about?: string;
  /** Work that goes on from earlier work (a wake after a card, an agent called by an answer): the message that work began with, however many steps came in between. */
  ask?: string;
  /** Whose word this row is, when it is not to be read from its message (modules/engine/word.ts). */
  word?: Word;
}

export interface TurnRow {
  id: string;
  threadId: string;
  agentId: string;
  /**
   * Who the turn runs for: the starter, or the person whose message caused it. The session opens for them: their work folder for the chat, their own user on a shared agent's computer, their
   * sign-ins. It is not who pays (F75): the account that pays may be another person's or the Space's.
   */
  asker: string;
  /** Who pays, when an account was resolved and it names one (`ResolvedAccount.payer`); absent when none did. Spend is counted here. */
  paidBy?: string;
  payerReason: AccountReason;
  model: string | null;
  state: TurnState;
  traceId: string;
  qseq: number;
  kind: QueueKind;
  routine: boolean;
  startedAt: number;
  endedAt: number | null;
  tokensIn: number;
  tokensOut: number;
  error: { code: string; message: string; taskId?: string; /** a paid key would answer in place of one that was refused, and waits for a yes */ refused?: true } | null;
  /** It failed on an account limit and its work goes on by itself at this time (epoch ms): not an end. */
  waits?: number;
  /** Receive of the triggering message to first text, minus the provider's own latency. The send budget row. */
  firstTokenOverheadMs: number | null;
  injected: number;
  /** What the reply's Details shows (chat.reply_details): filled as the turn runs, recorded with it by engine.turn.record. Absent on a row made by older code. */
  info?: TurnInfo;
}

/** A tool call of one turn, as the engine saw it: when it started and ended, whether it worked, and whether it was held for a person's yes. */
export interface ToolTrace {
  id: string;
  name: string;
  detail?: string;
  startedAt: number;
  endedAt?: number;
  ok?: boolean;
  held?: string;
  /** A short hash of what it was asked, so the same call again is known without keeping its words. Never shown. */
  mark?: string;
}
/** The turn left one account for another (or tried the same one again when the vendor was busy): from and to are account refs. */
export interface TurnSwitch {
  at: number;
  from: string;
  to: string;
  why: string;
}
/** The parts of a turn the turn record keeps for its Details. A count that is absent was not reported by the provider. */
export interface TurnInfo {
  effort?: Effort;
  /** The account that paid at the end (after any switch). */
  account?: { ref: string; driver: string; provider: string; kind: AccountKind; shared?: boolean; spaceKey?: boolean };
  /** Who paid and why, in a plain line (accounts/paid.ts). */
  paid?: string;
  /** When it stopped to wait for a person, epoch ms: what came after is no work, though the turn is only closed with the answer. */
  parkedAt?: number;
  /** The first word or thought, epoch ms. */
  firstTokenAt?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  reasoningTokens?: number;
  /** What the turn's last request sent, fresh and cached: the size of the chat as the model last saw it (the turn's token total adds every request of the turn together). */
  contextTokens?: number;
  /** The window of the model the turn ran on, when the engine reported it. */
  contextWindow?: number;
  /** What that size was made of, as measured when the turn was handed to the engine (context-parts.ts). */
  parts?: ContextParts;
  /** The provider's own dollar figure, summed over the turn's calls, when every call reported one. */
  costUsd?: number;
  /** Each timed step of the turn, oldest first: what a speed is read from, at any moment. */
  writes?: Array<{ at: number; tokens: number; ms: number }>;
  tools: ToolTrace[];
  switches: TurnSwitch[];
  /** Plain lines the engine kept for the Details, never shown in the chat (an engine's turn_note block): a saved conversation that could not be gone on from, say. */
  notes?: string[];
}

export interface SpendRow {
  agentId: string;
  turnId: string;
  payer: string;
  tokensIn: number;
  tokensOut: number;
}

/** Who stopped a turn: the principal's id and what they are. `system` is the engine itself (a limit, a lost lease, the host closing). */
export interface StoppedBy {
  id: string;
  kind: "person" | "guest" | "agent" | "system";
}

export type EngineEvent =
  | { type: "message.received"; threadId: string; messageId: string; threadSeq: number; authorId: string }
  /** A message is for an outside agent. Nothing runs here; it picks the message up when it next asks. */
  | {
      type: "agent.outside_asked";
      threadId: string;
      messageId: string;
      agentId: string;
      asker: string;
      /** The person the work is for, when they did not write the message themselves. */ job?: string;
      body: string;
    }
  /** a routine's turn was folded into a parked turn: it did not run, and its run ends the way the parked turn failed (the routine counts it, so one that cannot run ever pauses itself) */
  | {
      type: "routine.folded";
      threadId: string;
      agentId: string;
      qseq: number;
      code: string;
      asker: string;
      message?: string;
    }
  /** A wake for a thing already asked for: what the brake does with it, or would do while it only counts. */
  | {
      type: "wake.braked";
      threadId: string;
      agentId: string;
      qseq: number;
      about: string;
      from: string;
      run: "after" | "stop";
      ms?: number;
      first?: boolean;
      times?: number;
      applied: boolean;
    }
  | {
      type: "turn.queued";
      threadId: string;
      qseq: number;
      agentId: string;
      kind: QueueKind;
      priority: number;
      routine: boolean;
      steer: boolean;
    }
  | { type: "turn.started"; threadId: string; turnId: string; agentId: string; qseq: number; asker: string }
  | { type: "turn.block"; threadId: string; turnId: string; idx: number; kind: string }
  | { type: "turn.waiting"; threadId: string; reason: "hop_limit"; messageId: string; depth?: number }
  /** A tool call was held at the Gate (ARCH 6.7): the turn parks on the approval task and a wake continues it once the task is answered. */
  | {
      type: "turn.waiting";
      threadId: string;
      reason: "approval";
      turnId: string;
      agentId: string;
      taskId: string;
      runId?: string;
      /** the tool the held call was for */
      tool?: string;
    }
  /** A tool call was held on a card another turn waits on already: the turn goes on without it, and what it asked for is not done. */
  | { type: "turn.asked_elsewhere"; threadId: string; turnId: string; agentId: string }
  /** A parked turn was answered: what goes on with it is the queue row `qseq`. Said at the answer, before the wake runs. */
  | { type: "wake.queued"; threadId: string; turnId: string; qseq: number }
  /** A parked turn is over: its wake started as a turn of its own. */
  | { type: "turn.resumed"; threadId: string; turnId: string; agentId: string }
  | {
      type: "turn.completed"; threadId: string; turnId: string; agentId: string;
      /** what a person's own request changed (journal.ts didOf); absent for anything else */
      did?: string[];
    }
  | {
      type: "turn.failed";
      threadId: string;
      turnId: string;
      agentId: string;
      code: string;
      /** the account the turn ran on (its reference and engine), so the chat can say which sign-in needs doing */ account?: {
        ref: string;
        driver: string;
        kind?: AccountKind;
        name?: string;
        providerId?: string;
      };
      /** a turn a dead host left (code host_lost): its queue row and whom it ran for */ qseq?: number;
      asker?: string;
      /** what the engine knows of the failure, for the log only: never stored in an event, never shown to the person, scrubbed by the bridge before it is written */ message?: string;
      /** a usage-limit failure that said when the account is usable again (epoch ms) */ resetsAt?: number;
      /** the work is not over: it goes on by itself at this time (epoch ms) */ waits?: number;
      /** with waits: the chat was already told that this work waits */ quiet?: true;
      /** code paid_fallback: it is asked because a key was refused, not because a plan ran out */ refused?: true;
    }
  | {
      type: "turn.cancelled";
      threadId: string;
      turnId: string;
      agentId: string;
      /** why it was stopped: interrupt, stop, limit, left, moved, lease */ reason?: string;
      /** who stopped it: a person (or guest) who pressed Stop or sent a new message, an agent, or the system (a time-out, a shutdown, a limit). Absent when it is not known (a stop a restart closed) */ stoppedBy?: StoppedBy;
      /** set on a stopped turn a dead host left (recover): who it ran for, so the agent can still say in the chat that it stopped */ asker?: string;
      /** set with asker by recover: the queue row, so the dead turn's record is closed */ qseq?: number;
      /** set when a person stopped a turn that was still running: when it started, so the cards it raised can be taken back */ stoppedSince?: number;
      /** set when a turn that waited for a person was stopped and its card is to be taken back */ heldTaskId?: string;
    }
  | { type: "agent.handoff"; threadId: string; to: Placement }
  | { type: "queue.consumed"; threadId: string; qseq: number; messageId: string | null };

/** What an engine session streams back for one send (ARCH 6.6 DriverEvent). */
export type DriverEvent =
  | { type: "text"; text: string }
  | { type: "thinking"; text: string }
  | { type: "tool_call"; id: string; name: string; input: unknown }
  /** The model finished a step that asked for tools and now waits for their results: the calls yielded since the last step are the whole batch. Only a driver with parallelTools says it. */
  | { type: "tool_wait" }
  /** One step of the model, timed: the tokens it wrote and how long that took. Only a driver that saw both says it. */
  | { type: "speed"; tokens: number; ms: number }
  /** `args` on a tool_result is what the call of an engine that runs its own tools was given: for the journal only, never put in the chat */
  | { type: "block"; kind: string; payload?: unknown; args?: unknown }
  /**
   * inputTokens counts every input token, cache reads and writes included. The optional fields are present only when the provider reported them: cache reads and writes, reasoning tokens
   * (already inside outputTokens), and the provider's own price for the call in dollars (Claude Code's total_cost_usd, OpenRouter's usage.cost). Absent means not reported, never zero.
   */
  | {
      type: "usage";
      inputTokens: number;
      outputTokens: number;
      model?: string;
      contextTokens?: number;
      /** The model's own window, when the engine said it. */ contextWindow?: number;
      cacheReadTokens?: number;
      cacheWriteTokens?: number;
      reasoningTokens?: number;
      costUsd?: number;
    }
  /** A subscription limit window as the engine reported it (percent used 0 to 100, reset time in epoch ms). Kept per account; shown only when reported. */
  | { type: "limits"; window: "session" | "week"; pct: number; resetsAt?: number }
  /**
   * The model has nothing more to say and the send is about to end. Only a send that asked for it (TurnInput.checked) says it, at most once: the session waits here, and a message injected before the next event is read
   * is answered in this same send.
   */
  | { type: "finishing" }
  | { type: "done"; mentions?: readonly RouteMention[] }
  /** resetsAt: a limit refusal that said when the account or model is usable again (epoch ms). */
  | { type: "error"; code: string; message: string; resetsAt?: number; taskId?: string };

export interface ToolResult {
  ok: boolean;
  content: unknown;
}

/** One line the memory module recalled for a message: a fact (or note title) with where it is kept and the link to the chat, task or record it came from. */
export interface RecallLine {
  title: string;
  fact?: string;
  trueSince?: number;
  path: string;
  sourceLink?: string;
  /** "quote" is the exact words of a past chat message or run step (title = where it was said); "forum" is a post from the team's Forum (title = who wrote it); anything else is a fact or note. */
  kind?: "fact" | "quote" | "forum";
  /** The source id: a fact id for a fact, a message id or <thread>#<index> for a quote. A model passes it to memory_quote or memory_forget. */
  ref?: string;
  /** Who said a quote, and when. */
  by?: string;
  at?: number;
  /** A quote cut for the prompt: the rest is memory_quote with its ref. */
  cut?: boolean;
}

export interface TurnInput {
  threadId: string;
  turnId: string;
  /** The queue row this turn runs. A turn that is started again after a server stopped is a new turn on the same row. */
  qseq?: number;
  agent: EngineAgent;
  trigger: StoredMessage | null;
  /** Messages that waited together with the trigger and are answered in this same turn, oldest first. */
  waiting?: readonly StoredMessage[];
  /** Transcript window, oldest first. */
  history: readonly StoredMessage[];
  /** Listening agents, shown to the lead as context ("Docs is listening"). They run no inference. */
  listeners: readonly { id: string; role?: string }[];
  asker: string;
  /** The turn is a wake (a held call answered, a background task finished), not a message: nothing a person wrote started it. */
  wake?: boolean;
  /** The talk this turn belongs to starts at this message's number: `history` holds nothing older, and neither may anything else the model is given. Absent: the chat was never cut. */
  fromSeq?: number;
  /** Say "finishing" and wait there before the send ends (DriverEvent). */ checked?: boolean;
  /** How many times this agent's conversation in this chat had been erased when the history above was taken (an edit or a delete bumps it). The session's log refuses to be written to when it has moved since. */
  generation?: number;
  /** Set on the wake that continues a turn parked on a held tool call: the answer to that call. */
  resumed?: ResumedCall;
  /** What memory recalled for the message that caused this turn (memory.pointer, as the asker). Absent when nothing matched or memory is not available. */
  recall?: readonly RecallLine[];
  /** The ordered turn context (identity, where, skills, what the agent can do here, screen, time ...), built by the engine module as the asker; drivers render it (agent/src/turn-engine/context.ts). */
  context?: TurnContext;
  /** Told what each part of the context takes, once everything that changes the input has run. */
  measured?: (parts: ContextParts) => void;
  /**
   * Compact the engine's own context instead of answering (engine.compact): an engine with a compact of its own runs it, keeping what `keep` names, and reports a `compacted` block
   * ({ before?, after? } in tokens, as the engine said them). One without it answers engine.compact_unsupported; one with nothing to compact yet, engine.nothing_to_compact.
   */
  compact?: { keep: string };
  /** What the person asked to keep through every compaction of this chat ("Keep this every time"): an engine that shortens the conversation by itself puts it at the head of what stands for the dropped part. */
  keep?: string;
  /**
   * The same turn going on after the computer it started on went away (modules/engine/device-turns.ts): where it started, what it had already said, and the steps it had already taken (tool names,
   * in order). The engine continues from there and does not repeat a step that is done.
   */
  handover?: { from: string; said: string; steps: readonly string[] };
  /** A note from Vyre for this turn (a held call was answered: modules/engine/held-notes.ts). The engine's input only; never a chat message. */
  notice?: string;
  /** The waiting notes that are part of `notice`, each on its own: what may be looked up in memory is judged note by note (modules/engine/recall.ts). */
  notes?: readonly string[];
}

export interface ResumedCall {
  taskId: string;
  callId: string;
  toolName: string;
  approved: boolean;
  result: ToolResult;
}

export interface EngineSession {
  send(input: TurnInput): AsyncIterable<DriverEvent>;
  sendToolResult(callId: string, result: ToolResult): void;
  /** Steering: a queued message injected between steps. */
  inject(msg: StoredMessage): void;
  cancel(): Promise<void>;
  close(): Promise<void>;
  readonly warm: boolean;
  /** Background work of the engine that goes on after its last turn (helpers it started, shell jobs): the number still running. A session with any is not idle: the pool neither evicts nor closes it. */
  readonly background?: number;
  /** The session yields every tool call of a step, then tool_wait, and takes each result by id in any order: the engine may run independent calls together. */
  readonly parallelTools?: boolean;
  /** Latency the provider itself injected before the first event (fake providers); real drivers omit it. */
  readonly providerLatencyMs?: number;
}

/**
 * The account a turn runs on, as engine.account.resolve answered it. `ref` is the Vault handle (never a value); the opener fetches the secret itself through Vault fill.
 * `itemId` is the Vault item behind the handle, so usage can be metered against it. `payer` is the person who pays.
 */
/** What a session can say about itself beyond running turns. */
export interface SessionModel {
  /** The model that really runs. */ readonly model?: string;
}
export interface ResolvedAccount {
  ref: string;
  driver: string;
  provider: string;
  kind: AccountKind;
  payer: string;
  reason: ResolveReason;
  itemId?: string;
  /** The account's id in Settings (prv_...), so a failed turn opens that account in AI accounts. */
  providerId?: string;
  /** The account's name as its owner sees it (Details: Paid by). */
  name?: string;
  /** Which rule chose it (the Chat key, the chat's pick, an own-work account, a step's account, a Space account, a backup); absent for the asker's own. */
  via?: "thread" | "chat_key" | "work" | "step" | "space" | "backup" | "own";
  /** The account ahead of this one that had hit its monthly cap. */
  cappedFrom?: string;
  /** An account ahead of this one could not pay (signed out, failing, out of its limit): this is a fallback, not the person's first choice. */
  fellBack?: boolean;
  /** The payer's own paid key that somebody else chose: asked before it pays. */
  needsYes?: boolean;
  /** A key of the Space, not the person's own: `payer` is only whose turn it was. */
  shared?: boolean;
  /** The Space AI key everyone falls back to: the turn runs on one of the models it unlocks. */
  spaceKey?: boolean;
  /** No account serving the chat's model could pay: the turn runs on this account's default model (`to`, else the engine's default), and the chat says so (owner ruling 9). */
  modelFallback?: { from: string; to?: string; why?: "full" };
  /** The model this turn runs in place of the chat's standing one, with nothing to say about it: the person's own choice for this agent. */
  useModel?: string;
  /** The model the resolver chose for this turn (the chat's pick, else the agent's own model): what an agent the thread names no model for runs on, so no opener's view can leave it empty. */
  model?: string;
  /** An OpenAI-compatible endpoint names its own address (custom, local); `keyless` is a local server with no key. */
  base?: string;
  keyless?: boolean;
}
export interface AccountQuery {
  threadId: string;
  agentId: string;
  askerId: string;
  stepKey?: string;
  /** Accounts that already failed this turn: the answer skips them and follows the agent's order. */ unavailable?: readonly string[];
  /** What caused the turn, so the right Space AI accounts may pay (owner ruling 9): a chat message, a wake-up, or an agent acting unasked (a watcher: agent work). Absent: a chat. */
  kind?: "chat" | "wake" | "agent_work";
  /** Why the last account was left. "overloaded" is the vendor being busy, not a limit, so it is not set aside to rest. "refused": every account that failed this turn is a paid key the provider did not accept. */
  why?: "overloaded" | "refused";
  /** A look for another account while the first is set aside (a locked key): finding none is expected and is not said in the log. Only a turn that really has no account says so. */
  probe?: true;
  /** This caller stops the turn and asks when the answer says needsYes. Without it, a key that needs a yes is passed over. */
  mayAsk?: true;
}
/** A turn whose model the engine said is not available: who asked, on which account, and the engine's own words (Details only). */
export interface ModelQuery {
  threadId: string;
  agentId: string;
  askerId: string;
  account: ResolvedAccount;
  message: string;
}
export interface SessionSpec {
  threadId: string;
  /** The folder on the person's own computer this chat works in (modules/engine/folder-chat.ts). Set only for a turn placed on that computer. */
  folder?: string;
  /** What that folder brings, set only once its person has trusted it (modules/engine/folder-computer.ts). */
  brought?: { fingerprint: string; plugin: boolean; servers: Record<string, { command: string; args: string[]; env: Record<string, string> }> };
  /** Nobody but the asker reads this chat, so the computer may read their own notes (modules/engine/folder-computer.ts). */
  notesMine?: true;
  agent: EngineAgent;
  asker: string;
  turnId: string;
  traceId: string;
  account?: ResolvedAccount;
  /** A one-off request only (threadId oneshot_): the chats whose words are in it, so the Space's label rule can be asked about each. Empty: none. */
  chats?: readonly string[] | undefined;
  /** The chat's mode for this turn. Absent: the driver's older behaviour (a session of a step or a one-shot job has no chat mode). */
  mode?: ChatMode;
  /** "none": the session has no Vyre tools and no tools of its own (an automation's AI step answers in words and sends nothing). Absent: the agent's tools. */
  tools?: "none";
  /** The first message of the talk the turn belongs to, "" for a chat that was never cut (modules/engine/fresh-talk.ts). Absent: not known, or not a turn of a chat. */
  talkFrom?: string;
  /** With tools "none": still the agent talking as itself, with its own role and the chat (a new agent's hello), not the one-line prompt of an automation step. */
  talk?: boolean;
  /** The CLI engine's own tools the agent's lists switch off (tools/builtins.ts). An API driver has none of its own and ignores it. */
  builtinsOff?: readonly ("shell" | "read" | "write" | "web_search" | "web_fetch")[];
  /**
   * A one-shot model call (memory learning, upkeep): the agent's role is the whole system prompt, and nothing else goes with it. No tools, no MCP, no settings files, no CLAUDE.md or AGENTS.md,
   * no skills, no saved session. A CLI engine runs its leanest command (CommandOptions.lean); an API driver sends the role alone. Implies tools "none".
   */
  lean?: boolean;
  /** A one-shot for a person whose chats run on their own computer: its CLI engine process starts there, through the computer's link, never on the Space's server (modules/engine/node-turns.ts). */
  onDevice?: boolean;
}
export type OpenSession = (spec: SessionSpec) => Promise<EngineSession>;

export interface ReceiveResult {
  responders: string[];
  reason: RouteReason;
  qseqs: number[];
  messageId: string;
  /** An agent handed the chat to others with an @mention: who asked whom, for the chat's one-line chain ("Intake asked Docs"). */
  chain?: { from: string; to: string[] };
}
export interface PreviewResult {
  responders: string[];
  reason: RouteReason;
  listeners: string[];
  line: string;
}
