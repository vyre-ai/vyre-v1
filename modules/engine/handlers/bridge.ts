// The bridge between chat and the turn engine (ARCH 6.1, 6.2; P-L2_23a). Chat owns the conversation; the engine runs turns. This file is the only code that moves a message from one to the other.
//
//   in   a message.received consumer opens the thread in the engine (threads.get, history back-filled from chat) and calls engine.receive for any message the engine has not seen.
//   out  the engine's reply becomes one chat post by the agent: the text the engine stored, the blocks the driver streamed, in order, labelled via.routineOwner when the turn was a routine.
//        A block-only turn, and a turn that failed, was cancelled or parked on an approval, post blocks only (the engine stores no message for them).
//
// One source of truth: chat_message holds the conversation. engine_messages is a mirror keyed by the SAME id (a person's message is stored under the id chat gave it, an agent reply is posted
// to chat with the id the engine gave it as clientId), written only by the engine's own store, so the two cannot drift (a later edit is copied by the same consumer).
// No echo: a message.received for a message the engine already holds, or one the bridge posted itself (id prefix BRIDGE_PREFIX), is never fed back to engine.receive.
import { dropProgress } from "../progress-words.ts";
import { giveNamed, lookNamed, type Named } from "./named.ts";
import { agentDisplay } from "../agent-names.ts";
import { isOwnChat } from "../threads-note.ts";
import { HOME, jobAbout, OWN_THREAD, saidOnHomeAs, waitingOnHome } from "../../../agent/src/turn-engine/home-turn.ts";
import { calledAssistant } from "../own-assistant.ts";
import { AUTOMATION, wordsOf } from "../filled-by.ts";
import { AI_PAUSED, GOAL_BUDGET } from "../../../lib/words/failure.ts";
import type { ShellTurn } from "../shell-internet.ts";
import { messageHandled } from "../message-arrival.ts";
import { needsOwner } from "./routine-run.ts";
import { attachedLine } from "../../../agent/src/turn-engine/attached.ts";
import { askedIn, callsOff, isGoAhead, proposedIn, stoppedIn } from "../../../lib/asked.ts";
import { changedIn, endsIn, namedIn, smallTalk } from "../../../lib/named.ts";
import { withFiling } from "../filing-asks.ts";
import { formAsked, withLetter } from "../../../lib/letter-asked.ts";
import { answeredMessages, noteAnswered } from "../answered-message.ts";
import { one } from "../context.ts";
import { fileBase, stepClass, stepWords, testCounts } from "../../../lib/plain-words.ts";
import { turnStep, type TurnStep } from "../../../lib/turn-steps.ts";
import { stepsFor } from "./extra/turn-steps.ts";
import type { SoFar, Thought } from "../live-coalesce.ts";
import { engineToolBringsIn, NATIVE_OUTSIDE, NATIVE_SHELLS } from "../../../lib/outside.ts";
import { handleOf } from "../../../lib/person-handle.ts";
import { linksIn } from "../../../lib/grants.ts";
import { redact } from "../../../agent/src/transcript/sanitize.ts";
import { sessionWorkKey, workBlocks } from "../../../agent/src/tools/work-cards.ts";
import { ALL_AGENTS, route as routeOf } from "../../../lib/route.ts";
import { askPick, minutesFor, pickArrivals, pickedLine, type AsAsker } from "../pick-bridge.ts";
import { realClock } from "../../../kernel/src/clock/index.ts";
import { eraseOwn } from "../own-subagents.ts";
import { followDelete, followEdit } from "../cli-sessions.ts";
import { engineSaid, safeReason } from "../../../lib/engine-said.ts";
import { carryReads, hasShown, shutTo } from "../../../host/src/seams/answer-reads.ts";
import { ANSWER_HELD } from "../../../agent/src/turn-engine/engine.ts";
import { NOT_ANY_MORE, NOT_FOR_YOU, PRIVATELY } from "../answer-audience.ts";
import { chatAudience, othersRead } from "../../../lib/audience.ts";
import { isHostService } from "../../../lib/trust.ts";
import { findProgram } from "../cli-programs.ts";
import { engineIfBound, sqlMessages, sqlQueue, withMessageId, mintId } from "../projections.ts";
import { setUsing } from "../node-turns.ts";
import { engineThreadOf } from "../thread-open.ts";
import { peopleOf, settingsOf } from "../thread-open.ts";
import type { ThreadGet as OpenGet } from "../thread-open.ts";
import { forgetModes, stateOf } from "./control.ts";
import type { ReplyOutbox } from "../reply-outbox.ts";
import { repliesUnder } from "./live-replies.ts";
import type { EngineCtx } from "../projections.ts";
import type { TurnEngine } from "../../../agent/src/turn-engine/engine.ts";
import { isCheckNote } from "../../../agent/src/turn-engine/finish.ts";
import type {
  DriverEvent,
  EngineAgent,
  EngineEvent,
  EngineSession,
  OpenSession,
  StoredMessage,
  ThreadKind,
  TurnInput,
} from "../../../agent/src/turn-engine/types.ts";
import type { RouteMention } from "../../../lib/route.ts";
import { accountMayHaveArrived, kindReader } from "../../../lib/account-arrival.ts";
import { offerTurnOn } from "./turn-on.ts";
import { handWord, keepWord, pruneWords } from "../word.ts";
import type { InTurn, Word } from "../word.ts";

/** Tools whose card is posted while the turn runs: the words before the call are posted first, so the card follows the words that lead up to it. */
const CARD_TOOLS: ReadonlySet<string> = new Set(["plan_propose", "ask_question"]);

/** Messages the bridge posts on its own (blocks only) carry this id prefix, so a consumer sees them as ours without a lookup. */
/** A failure that setup on the server causes and a retry cannot cure: the sandbox cannot make a namespace (bwrap, no user namespaces), or the engine image is not on the server. */
export function serverCause(message: string): "sandbox" | "image" | undefined {
  if (
    /bwrap|new namespace|user namespace|unshare|operation not permitted.*namespace|sandbox.*(?:could not|cannot|failed to) start/i.test(
      message,
    )
  )
    return "sandbox";
  if (
    /(?:no such|missing|unable to find|not found|not built|pull access denied)[^\n]{0,40}image|image[^\n]{0,40}(?:not found|is missing|missing|not built|no such)/i.test(
      message,
    )
  )
    return "image";
  return undefined;
}

export const BRIDGE_PREFIX = "msg_brg";
const HISTORY = 50;
/** How long a typed-message row is kept: it is read only for a turn running or queued now. */
const TYPED_KEEP_MS = 7 * 24 * 3600 * 1000;
/**
 * Which orders that have not gone out yet these words take back. On Home every job shares one chat, so all of them do, but thanks, a yes and a greeting. A new job does too: words that look like
 * one can be a change of mind ("Write more politely"), and one question too many is cheap. In any other chat the agent reads the words itself, and only a plain stop reaches the jobs that left it.
 */
const takesBack = (body: string, home: boolean): Record<string, unknown> =>
  home ? (smallTalk(body) ? {} : { callsOff: "here" }) : callsOff(body) ? { callsOff: "jobs" } : {};
const brgId = (): string => BRIDGE_PREFIX + mintId("b").slice(2);

export interface PostBlock {
  type: string;
  v: number;
  data: unknown;
}
export interface AgentPost {
  /** the person whose turn this is; the agent posts for them */
  actingFor?: string;
  /** a key of the Space paid for this turn, so the reply is not on that person's account */
  sharedKey?: boolean;
  threadId: string;
  /** the chat the words were written in, when that is not the chat they go to */
  from?: string;
  body: string;
  blocks: PostBlock[];
  mentions: RouteMention[];
  clientId: string;
  via?: { routineOwner: string };
  /** which turn wrote it: chat counts the messages of one turn as one answer */
  turn?: string;
  /** the turn ended with this post, and how */
  ends?: { as: "done" | "failed"; last?: string };
}
/** Run chat.post as the agent (the host seam builds the call with the agent as principal; a person's ctx cannot speak for an agent). */
export type PostAs = (agentId: string, post: AgentPost) => Promise<unknown>;

/** Run a capability for a person through the real pipeline, so what a turn reads is what that person may read (the host builds the call; spec 6.3). */
export type CallAs = (cap: string, input: unknown, personId: string) => Promise<unknown>;

/**
 * "Tell Andrea the deck is ready": a name the person typed is also the teammate it names (lane l-agentdm). For each send to a bare name, every active person in the Space whose first name, last name or full
 * name is that name gets a row of their own (their id), so the Gate lets an agent's message_person to them through this turn. Read as the person who typed it; a name that matches nobody adds nothing.
 */
export async function withTeammates(
  call: (cap: string, input: unknown) => Promise<unknown>,
  asked: Array<{ act: string; target: string }>,
): Promise<Array<{ act: string; target: string }>> {
  const out = [...asked];
  for (const a of asked) {
    if (a.act !== "send" || !/^[a-z][a-z'-]{1,40}$/.test(a.target)) continue;
    try {
      const r = (await call("access.principals.list", {
        kind: "person",
        status: "active",
        q: a.target,
        limit: 20,
      })) as { principals?: Array<{ id?: string; name?: string }> } | null;
      for (const p of r?.principals ?? []) {
        const parts = String(p.name ?? "")
          .toLowerCase()
          .split(/\s+/)
          .filter(Boolean);
        if (typeof p.id === "string" && (parts.includes(a.target) || parts.join(" ") === a.target)) {
          out.push({ act: "send", target: p.id });
          out.push({ act: "send", target: handleOf(String(p.name ?? ""), p.id) });
        }
      }
    } catch {
      /* no directory here: the name alone stands */
    }
  }
  return out;
}

/** What a reader of a live turn is told (the host turns each into one `turn` frame to the people who may read the thread): the turn opened, a piece of its text, the turn ended, and which chat message the finished turn became. */
export type StreamEvent =
  | {
      kind: "start";
      threadId: string;
      turnId: string;
      agentId: string;
      asker: string;
      /** the message that started the turn, so a screen puts the reply after it and before what is sent meanwhile */ triggerId?: string;
    }
  | {
      kind: "delta";
      threadId: string;
      turnId: string;
      agentId: string;
      text: string;
      /** characters of the turn before this piece, so a reader who also fetched the text so far never doubles or drops a piece */ at: number;
      /** The turn read something (records, files, mail...): its text goes live to the asker only, until the answer is checked against everyone in the chat (answer-audience.ts). */
      asker?: string;
      privately?: boolean;
    }
  /**
   * What a subagent said or used, for its record in the Run tree (crew-watch only; never sent to the live view). `parent` is the call that started the subagent; `id` is the message's.
   */
  | {
      kind: "sub";
      threadId: string;
      turnId: string;
      agentId: string;
      id: string;
      parent: string;
      said?: string;
      usage?: { inputTokens: number; outputTokens: number; cacheReadTokens?: number; model?: string };
    }
  /** A step of the turn (a tool call or its result): what the agent is doing, for the line under its reply. Names only; no input. */
  | {
      kind: "step";
      threadId: string;
      turnId: string;
      agentId: string;
      phase: "call" | "result" | "input";
      id: string;
      name?: string;
      ok?: boolean;
      /** what the call touches, in safe words (a file name, a query): for the live line only */ detail?: string;
      /** Who the turn runs for: a subagent's own lines go to them alone (live-coalesce.ts, the host's stream). */
      asker?: string;
      /** This line is the task line of the subagent that `parent` names (asker only). */
      title?: boolean;
      /** The call a subagent made this step under: the id of the Agent call that started that subagent (crew rows read it; the live line does not). */
      parent?: string;
      /** What a subagent returned, on the result of the call that started it. Never sent to a screen's live line (live-coalesce.ts drops it); the crew row keeps it. */
      result?: string;
      /** The result only says the work STARTED (a helper or shell job in the background): it is not finished, and the crew row stays working until its own end. */
      launched?: boolean;
    }
  /** Steps gathered to about one frame a second for the screens (live-coalesce.ts): what the fan-out sends instead of each `step`. */
  | {
      kind: "steps";
      threadId: string;
      turnId: string;
      agentId: string;
      steps: Array<{
        phase: "call" | "result" | "input";
        id: string;
        name?: string;
        ok?: boolean;
        detail?: string;
        parent?: string;
      }>;
      /** Who the frame is for when it is split: the asker's frame carries what each step touched, the others' frame the same steps without it (live-coalesce.ts, F51). */
      asker?: string;
      audience?: "asker" | "others";
    }
  /** What a subagent of the engine is on, from its own lines: for the person the turn runs for alone. */
  | {
      kind: "substeps";
      threadId: string;
      turnId: string;
      agentId: string;
      asker: string;
      steps: Array<{
        phase: "call" | "result" | "input";
        id: string;
        name?: string;
        ok?: boolean;
        detail?: string;
        parent: string;
      }>;
    }
  /** A piece of the thinking the provider sent. It goes only to the person whose turn it is (hole 8), over the live link; it is never logged and never saved. */
  | {
      kind: "thinking";
      threadId: string;
      turnId: string;
      agentId: string;
      text: string;
      /** when the paragraph this piece belongs to began, and the characters of it before this piece (live-coalesce.ts) */ at?: number;
      from?: number;
      asker?: string;
    }
  | {
      kind: "end";
      threadId: string;
      turnId: string;
      agentId: string;
      state: "done" | "failed" | "cancelled" | "waiting";
      /** why a failed turn failed; host_lost means the server stopped under it */ code?: string;
      /** the turn waits for a person to press something, not for an AI plan to have room */ parked?: boolean;
    }
  | { kind: "final"; threadId: string; turnId: string; agentId: string; messageId: string | null };

export interface BridgeOptions {
  /** The audience check for words the agent had not finished (answer-audience.ts): what of them the chat may show. Absent: they are posted unchecked. */
  screenWords?: (q: { threadId: string; agentId: string; asker: string; reply: string }) => Promise<Words>;
  postAs: PostAs;
  /** Vyre's own line when the license rule stops the agent writing why it did not answer (license-line.ts). */
  licenseLine?: (threadId: string, at: { turnId: string; code: string; asker?: string }) => Promise<void>;
  /** Vyre's own line in a chat, for a rule refusal the agent cannot post (a confidential chat it may not open). */
  ruleLine?: (threadId: string, body: string) => Promise<unknown>;
  /** May this person read this chat now? Absent: nobody is said to be shut out. */
  mayRead?: (threadId: string, person: string) => boolean;
  /** The engine's own rows, to say which try a failed turn was made from. */
  db?: EngineCtx["db"];
  /** Live turn events for the host to fan out over the live socket. A throw here never touches the turn. */
  stream?: (e: StreamEvent) => void;
  /** Reads of the chat run as the person whose message started the turn. A private chat answers only to its members, so the host's system principal cannot read it. Without it the consumer's own ctx reads. */
  callAs?: CallAs;
  log?: { warn(msg: string, attrs?: Record<string, unknown>): void };
  now?: () => number;
  /** What a turn did until now (live-coalesce.ts): its steps, its thinking and when it began. */
  soFar?: (turnId: string) => SoFar | undefined;
  /** An agent whose reply is addressed to the person whose turn it was (an @mention), so it reaches them and no agent answers it: a reviewer's verdict. */
  addressAsker?: (threadId: string, agentId: string) => boolean;
  /** Can the built-in shell of this turn reach the internet (shell-internet.ts)? Absent: it can. */
  shellOnline?: (turn: ShellTurn) => Promise<boolean>;
  /** Where a turn's answer is kept until the chat has it, so a killed server loses none. */
  outbox?: ReplyOutbox;
  /** The model request of "Let Vyre pick", and how long it may take. Without the first nobody is picked. */
  asAsker?: AsAsker;
  pickTimeoutMs?: number;
  /** Waits before a post that came too fast is tried again. Tests pass their own. */
  pause?: (ms: number) => Promise<void>;
}

/** Does this agent run outside Vyre? Read as the server: an outside agent is hidden from everyone but its owner, and a teammate's message must not start a turn for it. */
const runsOutside = (ctx: EngineCtx, agentId: string): Promise<boolean> =>
  ctx.call("agents.get", { agentId }).then(
    (r) => (r as { agent?: { runtime?: string } } | null)?.agent?.runtime === "outside",
    () => false,
  );

export interface BridgeEvent {
  name: string;
  subject?: string;
  payload: Record<string, unknown>;
  /** who did it */ actor?: string;
  /** the device the message was sent from */ device?: string;
  /** the person who wrote it has no standing in the Space (a guest): the host says so from the kernel's snapshot when it hands the event over */
  outsider?: boolean;
}

export interface Bridge {
  /** Connect the engine built after the bridge (the engine needs `tap` for its openSession, the bridge needs the engine). */
  attach(engine: TurnEngine): () => void;
  /** Wrap the engine's openSession so the blocks a driver streams reach the chat post. */
  tap(open: OpenSession): OpenSession;
  /** message.received / message.edited from the event log. */
  onEvent(ctx: EngineCtx, event: BridgeEvent): Promise<{ skipped?: string; receivedAs?: string[] }>;
  /** Post the answers a killed server left. Once, when the engine is up. */
  resend(): void;
  /** Resolves when every chat post queued so far is done (tests, shutdown). */
  flush(): Promise<void>;
  /** Messages that waited for a pick when the server stopped, or that could not be handed over, are seen to again. */
  pickSweep(ctx: EngineCtx): void;
  /** The agents of a chat changed (added, removed, Listening, topics, hours, style): the engine reads the line-up again before the next message. */
  /** The agents of a chat changed. `seat`: the agent that was given a place, and which one. */
  rosterChanged(threadId: string, seat?: { agentId: string; mode: string }): void;
  /** A line of Vyre's own under the answer this turn is about to post. */
  addLine(turnId: string, text: string): void;
  /** That line, for the private copy of an answer that is held back. */
  lineOf(turnId: string): string | undefined;
  /** The turns being written in a thread right now, with the text so far (a chat opened or reconnected mid-turn). */
  /** `who`: the person who asks, in person. Only the one the turn runs for gets its thinking, what its steps touched, and words that are private for now. */
  liveTurns(threadId: string, who?: string): LiveTurnRow[];
  /** The chats in which a turn is being written now. */
  writingIn(): string[];
}

/** One turn being written, for a chat opened in the middle of it. */
export interface LiveTurnRow {
  turnId: string;
  agentId: string;
  text: string;
  step?: string;
  model?: string;
  /** how long it runs, ms: a length and not a time, so the reader's own clock may be wrong */
  elapsed?: number;
  steps?: Array<TurnStep & { name: string }>;
  thoughts?: Thought[];
  /** the replies it runs in, when that is not the chat asked about */
  threadId?: string;
}

interface Segment {
  blocks: PostBlock[];
  text: string;
  mentions: number;
  t0?: number;
  /** the call it is inside now, in plain words once asked */ step?: { id: string; name: string; detail?: string };
  calls?: Map<string, { name: string; at: number }>;
  /** its live text goes to the asker only */ private?: boolean;
  /** the agent holds something here that is closed to the asker now: for the rest of the turn nothing it writes or touches shows live, not even to them */ held?: boolean;
  /** when that was last asked; unset after a call, which may have read something new */ asked?: number;
  /** the model really running this turn */ model?: string;
  /** words already posted on their own before a card, so the reply the engine stores does not say them twice */ posted?: string;
  /** where the words after its last step start in `text` */ closing?: number;
  /** every such place, one for each step that words followed (progress-words.ts) */ cuts?: number[];
  /** where the answer that counts starts in `text`: Vyre's check sent the agent back, and what it wrote before is not the answer any more */ from?: number;
  /** what `posted` held before that */ before?: string;
  /** a line of Vyre's own about the finished answer. It says names from it, so it is kept apart from the blocks and goes only where the answer goes */ line?: string;
}
interface Ready {
  blocks: PostBlock[];
  text: string;
  closing?: number;
  cuts?: number[];
  mentions: number;
  routineOwner: string | null;
  turnId: string;
  posted?: string;
  before?: string;
  line?: string;
}

/** The words after the last step, where the answer usually is. Nothing when they are not how the posted answer ends: it was held back or changed on the way. */
const lastWords = (r: Ready, body: string): { last?: string } => {
  const last = r.closing === undefined ? "" : r.text.slice(r.closing).trim();
  return last !== "" && body.trimEnd().endsWith(last) ? { last } : {};
};

/** The words of a turn that ended early: those written after the check sent the agent back, or what it had said when there are none. */
const endWords = (seg: Segment): string => {
  const now = seg.text.slice(seg.from ?? 0);
  return now.trim() === "" || seg.from === undefined ? seg.text : now.trimStart();
};

const SHELL_STEP = /^(?:bash|shell|terminal_run|exec|run_command|command_execution|command)$/i;
/** The lines of a command's output that say how a test run went: counts and the names that failed. Nothing else is kept. */
export function testLines(output: string): string {
  return output
    .split("\n")
    .map((l) => l.trim())
    .filter(
      (l) =>
        /^(?:ℹ\s+(?:pass|fail)\s+\d+|✖\s+\S|not ok\b|FAIL\b|Tests:|\d+\s+(?:passed|passing|failed|failing))/i.test(
          l,
        ) || /\b\d+\s+(?:passed|passing|failed|failing)\b/i.test(l),
    )
    .slice(-12)
    .join("\n")
    .slice(0, 500);
}

const str = (v: unknown): string => (typeof v === "string" ? v : "");
/** What a poked agent is told, after the line that poked it. Only the agent reads this copy. */
const POKE_NOTE =
  "\n\n[You were poked: answer the person who poked you, from the last 12 messages and tool calls above. To read further back in this chat, call chat_history_page with the number of the oldest message you can see.]";

/** An engine error can echo a key or a token. It goes to the log only: it passes the shared credential redactor (agent/src/transcript/sanitize.ts, the same rules as every transcript) and is cut to 300 characters. The key is `why`: the sink drops a key named message. */
export const scrub = (text: string): string => redact(text.slice(0, 600)).text.slice(0, 300);

/** An id of a thing a screen can open (ui/src/v2/md.ts opensAs). */
const OUR_THING = /\b(?:tsk|prj|fil|thr|gol|sit)_[A-Za-z0-9-]{6,}\b/;
/** The thing a tool answered with, when its answer is one thing with an id of ours (a file or a task it just made). */
const refOf = (content: unknown): { ref?: string } => {
  const id = (content as { id?: unknown } | null)?.id;
  return typeof id === "string" && OUR_THING.test(id) ? { ref: id } : {};
};
/** A message carries at most this many blocks (modules/chat/projections.ts MAX_BLOCKS); the bridge keeps to it so a long turn's reply is never refused. */
const MAX_POST_BLOCKS = 20;
const STEP_BLOCKS: ReadonlySet<string> = new Set(["tool_call", "tool_result"]);

/**
 * The blocks of one reply, fitted under the limit without losing anything a person reads. Tool steps (a call and its result) are bookkeeping: past the limit they fold into one "tool_steps" block that
 * counts them, leading the message. Every other block (a card, a file, a question) is kept; if those alone are over the limit the rest go in follow-up messages, in order. Text is never touched.
 */
export function fitBlocks(blocks: readonly PostBlock[]): PostBlock[][] {
  if (blocks.length <= MAX_POST_BLOCKS) return [[...blocks]];
  const steps = blocks.filter((b) => STEP_BLOCKS.has(b.type));
  const keep = blocks.filter((b) => !STEP_BLOCKS.has(b.type));
  const failed = steps.filter(
    (b) => b.type === "tool_result" && (b.data as { ok?: unknown } | null)?.ok === false,
  ).length;
  // each call with how it ended, so the line under the reply can still say what was done and open it
  const data = (b: PostBlock): Record<string, unknown> => (b.data ?? {}) as Record<string, unknown>;
  const ends = new Map(steps.filter((b) => b.type === "tool_result").map((b) => [data(b)["id"], data(b)]));
  const list = steps
    .filter((b) => b.type === "tool_call")
    .map((b) => {
      const call = data(b);
      const end = ends.get(call["id"]);
      const kept: Record<string, unknown> = {};
      for (const k of ["id", "name", "label", "ran", "ref", "at"]) if (call[k] !== undefined) kept[k] = call[k];
      for (const k of ["ok", "secs", "ms", "ref"]) if (end?.[k] !== undefined) kept[k] = end[k];
      return end ? { ...kept, ended: true } : kept;
    });
  const turnSecs = steps.map((b) => data(b)["turnSecs"]).find((x) => x !== undefined);
  const summary: PostBlock = {
    type: "tool_steps",
    v: 1,
    data: {
      calls: steps.filter((b) => b.type === "tool_call").length,
      results: steps.filter((b) => b.type === "tool_result").length,
      failed,
      list,
      ...(turnSecs !== undefined ? { turnSecs } : {}),
    },
  };
  const all = steps.length > 0 ? [summary, ...keep] : keep;
  const out: PostBlock[][] = [];
  for (let i = 0; i < all.length; i += MAX_POST_BLOCKS) out.push(all.slice(i, i + MAX_POST_BLOCKS));
  return out;
}

/** The code of a refused post: a running server carries it inside `error`, a plain error on itself. */
const codeOf = (e: unknown): unknown => {
  const x = e as { code?: unknown; error?: { code?: unknown } } | null;
  return x?.error?.code ?? x?.code;
};

/** What of an agent's words goes into the chat. */
export interface Words {
  body: string;
  withheld: boolean;
}

/** What the chat reads in the place of an answer that was held back. */
const HELD_BACK: ReadonlySet<string> = new Set([PRIVATELY, NOT_FOR_YOU, NOT_ANY_MORE, ANSWER_HELD]);
/** Vyre's line for an answer that may not be posted: every post speaks for the one who asked, and they were taken out. */
const ASKER_GONE = "The answer is not shown here, because the person who asked can no longer open this chat.";
const noteBlock = (text: string): PostBlock => ({ type: "turn_status", v: 1, data: { state: "note", text } });
/** A card's title is the agent's own words about what it read: it goes with them. */
const noCards = (blocks: readonly PostBlock[]): PostBlock[] => blocks.filter((b) => b.type !== "link_card");

export function createBridge(o: BridgeOptions): Bridge {
  let engine: TurnEngine | null = null;
  const opened = new Set<string>();
  const writing = new Map<string, { threadId: string; agentId: string }>(); // turnId -> a turn that has started and not ended
  const live = new Map<string, Segment>(); // turnId -> what the driver streamed so far
  const ready = new Map<string, Ready>(); // `${thread}:${agent}` -> a completed turn waiting for the engine to store its reply
  const turns = new Map<string, { routineOwner: string | null }>();
  const emit = (e: StreamEvent): void => {
    try {
      o.stream?.(e);
    } catch {
      /* a live view must never fail a turn */
    }
  };
  const askerOf = new Map<string, string>(); // threadId -> the person whose turn ran last: the fallback for a post that names no turn
  // turnId -> the person that turn runs for. A post of a turn speaks for that turn's person, never for whoever's turn started last in the thread (two people's turns of two agents can overlap in a channel).
  const askerOfTurn = new Map<string, string>();
  const askerFor = (threadId: string, turnId?: string): string | undefined =>
    (turnId !== undefined ? askerOfTurn.get(turnId) : undefined) ?? askerOf.get(threadId);
  const onSharedKey = new Set<string>(); // threadId|agentId: the account of this agent's turn here is a key of the Space
  const chains = new Map<string, Promise<void>>(); // per thread: posts go out one after another, in the order the events arrived
  const warn = (msg: string, attrs?: Record<string, unknown>): void => o.log?.warn(msg, attrs);
  const dirty = new Set<string>(); // threads whose agents changed in the chat since the engine last read them
  const seated = new Map<string, Set<string>>(); // of those, the agents that were given a place (Lead or Listening) since
  const withSettings = new Set<string>(); // threads where some agent has Listening, topics, hours or a style set: read the line-up before every message
  const homeOf = new Map<string, string>(); // thread id -> the chat it answers for, where agents reply in a thread under the asking message
  const helperOf = new Map<string, string>(); // a helper's own thread, or a job's thread -> the chat that started it, where the person is (gate blocker, 12 Nov)
  const pokedBy = new Map<string, string>(); // `${thread}:${agent}` -> the person who poked it: the reply says so

  // A guest's words are for the people of the channel: no agent turn starts for someone with no standing in the Space. The host says who that is with each event (BridgeEvent.outsider, read from the kernel's
  // snapshot): the bridge asks nobody, so nothing a guest does (a flood of calls that the rate limit refuses, say) can make it read them as a member.
  const GUEST_LINE = "Agents answer members of this Space";
  /** The id of a line Vyre itself adds to a chat: the same words give the same id, so a replay says it once. */
  const lineId = async (words: string): Promise<string> => {
    const sum = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(words));
    return (
      BRIDGE_PREFIX +
      [...new Uint8Array(sum)]
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("")
        .slice(0, 24)
    );
  };
  /** The one quiet line under a guest's first mention of an agent in a chat: the same id for the same guest in the same chat, so a replay or a second mention says it once. */
  const sayGuestLine = async (threadId: string, agentId: string, guestId: string): Promise<void> => {
    const clientId = await lineId(`guest-line|${threadId}|${guestId}`);
    try {
      await o.postAs(agentId, {
        actingFor: guestId,
        threadId,
        body: "",
        mentions: [],
        clientId,
        blocks: [{ type: "turn_status", v: 1, data: { state: "note", text: GUEST_LINE } }],
      });
    } catch (e) {
      warn("could not say that agents answer members", { threadId, error: String(e) });
    }
  };

  const askerMention = (threadId: string, agentId: string, turnId?: string): AgentPost["mentions"] => {
    const who = askerFor(threadId, turnId);
    return who && o.addressAsker?.(threadId, agentId) ? [{ kind: "person", id: who }] : [];
  };

  /** Unfinished words, checked. Called in the step the event arrives in: the check reads the turn's notes before the next turn clears them. */
  const checked = (threadId: string, agentId: string, text: string, turnId: string, blocks: readonly PostBlock[] = []): Promise<Words> | undefined => {
    const asker = askerFor(threadId, turnId);
    if (!o.screenWords || asker === undefined || (text.trim() === "" && !blocks.some((b) => b.type === "link_card"))) return undefined;
    return o
      .screenWords({ threadId, agentId, asker, reply: text })
      .catch(() => ({ body: ANSWER_HELD, withheld: true }));
  };

  /** `kept`: this is a turn's answer. It is saved here, in the step that marks the work done, and goes when the chat has it or was told that it failed. */
  const enqueuePost = (threadId: string, agentId: string, post: AgentPost, turnId?: string, kept = false, words?: Promise<Words>, over = false): void => {
    const asker = askerFor(threadId, turnId); // read now, for this turn: not when the chain gets to it
    const whole: AgentPost = {
      ...post,
      ...(turnId ? { turn: turnId } : {}),
      ...(asker ? { actingFor: asker, ...(onSharedKey.has(`${threadId}|${agentId}`) ? { sharedKey: true } : {}) } : {}),
    };
    const moreIds = fitBlocks(post.blocks).slice(1).map(brgId);
    if (kept) o.outbox?.save({ agentId, turnId: turnId ?? "", post: whole, moreIds });
    send(agentId, whole, moreIds, turnId, kept, words, over);
  };

  // the timer does not hold a stopping server open
  const pause = o.pause ?? ((ms: number) => new Promise<void>((r) => realClock.setTimer(ms, r).unref?.()));

  /** An agent that answers many chats at once passes the limit on posts. Its answer waits here, in its chat's own line, so the order stays. When the server stops, the wait ends and the answer stays on the list. */
  const postInTurn = async (agentId: string, p: AgentPost): Promise<void> => {
    for (let ms = 1_000; ; ms = Math.min(ms * 2, 15_000)) {
      try {
        await o.postAs(agentId, p);
        return;
      } catch (e) {
        if (codeOf(e) !== "rate_limit.exceeded" || closed) throw e;
        await pause(ms);
        if (closed) throw e;
      }
    }
  };

  /** Refused because this person may not read the chat any more. Both must say so: while access is read again the check says no to everybody, and the post is refused as unavailable. */
  const shutOut = (threadId: string, person: string, refused: unknown): boolean => {
    const code = String(codeOf(refused));
    if (code !== "validation.not_found" && !code.startsWith("permission.")) return false;
    try {
      return o.mayRead?.(threadId, person) === false;
    } catch (e) {
      // a check that could not run is no proof
      warn("the bridge could not check who may still open a chat", { threadId, error: String(e) });
      return false;
    }
  };

  const send = (
    agentId: string,
    post: AgentPost,
    moreIds: string[],
    turnId: string | undefined,
    kept: boolean,
    words?: Promise<Words>,
    over = false, // the turn ended here without an answer, and does not go on by itself
  ): void => {
    const threadId = post.threadId;
    const prev = chains.get(threadId) ?? Promise.resolve();
    const next = prev.then(async () => {
      const v = await words;
      if (v) post = { ...post, body: v.body, ...(v.withheld ? { blocks: noCards(post.blocks) } : {}) };
      const as = (p: AgentPost): AgentPost => ({
        ...p,
        ...(post.actingFor ? { actingFor: post.actingFor } : {}),
        ...(post.sharedKey ? { sharedKey: true } : {}),
        ...(post.turn ? { turn: post.turn } : {}),
      });
      let posted = false;
      let said = false; // the chat has the answer, or knows that it failed
      const [first = [], ...more] = fitBlocks(post.blocks);
      try {
        await postInTurn(agentId, as({ ...post, blocks: first }));
        posted = true;
        // what did not fit goes after it, in order, as messages of their own
        for (const [i, rest] of more.entries())
          await postInTurn(
            agentId,
            as({
              threadId,
              body: "",
              blocks: rest,
              mentions: [],
              clientId: moreIds[i] ?? brgId(),
              ...(post.via ? { via: post.via } : {}),
            }),
          );
        said = true;
      } catch (e) {
        warn("the bridge could not post an agent reply", {
          threadId,
          agentId,
          error: e instanceof Error ? e.message : String(e),
        });
        const status = post.blocks?.filter((b) => b.type === "turn_status").map((b) => b.data as { code?: unknown; detail?: unknown } | null);
        const why = status?.find((d) => d?.code === "engine.policy_model")?.detail;
        const code = status?.map((d) => d?.code).find((c): c is string => typeof c === "string");
        // no license: the agent may not write at all, so Vyre says it in its own name (license-line.ts)
        if (!posted && code && codeOf(e) === "permission.license_required" && o.licenseLine) {
          await o
            .licenseLine(threadId, { turnId: turnId ?? "", code, ...(post.actingFor ? { asker: post.actingFor } : {}) })
            .then(() => {
              said = true;
            })
            .catch((no: unknown) => {
              warn("the bridge could not say why nobody answered", { threadId, error: String(no) });
            });
        } else if (!posted && typeof why === "string" && o.ruleLine) {
          await o.ruleLine(threadId, why).catch((no: unknown) => {
            warn("the bridge could not say why nobody answered", { threadId, error: String(no) });
          });
        } else if (!posted && !(kept && closed)) {
          // A reply must never vanish: say so in the chat with a failed turn the person can retry, and keep the words if the words were the part that could not go.
          const failure: PostBlock = {
            type: "turn_status",
            v: 1,
            data: { state: "failed", turnId: turnId ?? "", code: "engine.post_failed" },
          };
          try {
            await o.postAs(
              agentId,
              as({
                threadId,
                body: post.body,
                blocks: [failure],
                mentions: post.mentions,
                clientId: brgId(),
                ...(post.via ? { via: post.via } : {}),
              }),
            );
            said = true;
          } catch (again) {
            try {
              await o.postAs(agentId, as({ threadId, body: "", blocks: [failure], mentions: [], clientId: brgId() }));
              said = true;
            } catch (last) {
              warn("the bridge could not even say that a reply was lost", {
                threadId,
                agentId,
                error: last instanceof Error ? last.message : String(again),
              });
              // told in Vyre's own name, the answer is off the list too: they may be let in again, and it would turn up days later
              // a stopped or failed turn has no saved answer, and the chat waits for one all the same
              if ((kept || over) && !closed && post.actingFor && o.ruleLine && shutOut(threadId, post.actingFor, last))
                await o.ruleLine(threadId, ASKER_GONE).then(
                  () => {
                    said = true;
                  },
                  (no: unknown) => {
                    warn("the bridge could not say why nobody answered", { threadId, error: String(no) });
                  },
                );
            }
          }
        }
      }
      if (kept && said && !closed)
        try {
          o.outbox?.drop(post.clientId);
        } catch (e) {
          // it stays saved and is posted again at the next start, under the same key: the chat keeps one
          warn("a posted reply could not be taken off the list", { threadId, error: String(e) });
        }
      // a button to turn an agent's missing tools on follows the answer, never leads it (turn-on.ts)
      if (posted && kept && post.actingFor && o.callAs)
        await offerTurnOn({ callAs: o.callAs, postAs: o.postAs, idFor: lineId }, agentId, threadId, post.actingFor).catch((e: unknown) => {
          warn("could not offer to turn tools on", { threadId, error: String(e) });
        });
      if (turnId) emit({ kind: "final", threadId, turnId, agentId, messageId: posted ? post.clientId : null }); // after the post: the row exists when the reader hears which one it is
    });
    chains.set(threadId, next);
  };

  type Ended =
    | Extract<EngineEvent, { type: "turn.failed" | "turn.cancelled" }>
    | Extract<EngineEvent, { type: "turn.waiting"; reason: "approval" }>;
  const retryOf = (turnId: string): string | undefined =>
    (o.db?.all("SELECT retry_of FROM engine_turns WHERE turn_id = ?", turnId)[0] as { retry_of?: string | null } | undefined)?.retry_of ?? undefined;
  const status = (e: Ended): PostBlock => {
    if (e.type === "turn.waiting")
      return { type: "turn_status", v: 1, data: { state: "waiting", turnId: e.turnId, taskId: e.taskId } };
    if (e.type === "turn.failed") {
      // An engine that is not installed names its program (a fixed few, never free text), so the chat can offer to install it, and why Vyre's own install did not finish (a fixed word in brackets).
      const program =
        e.code === "engine.cli_missing"
          ? /^(claude|codex|grok) is not installed/.exec(e.message ?? "")?.[1]
          : undefined;
      const setup = program
        ? /\((offline|checksum|unsupported|disk|failed)\)\.?$/.exec(e.message ?? "")?.[1]
        : undefined;
      // A Vault that could not be read gives the code it answered with (a fixed word shape, never the text that came with it).
      const reason =
        e.code === "engine.vault_unreadable"
          ? (/^The Vault could not read the sign-in [\w.-]+(?: \([\w]+\))?: ([a-z_]+(?:\.[a-z_]+)*)\.$/.exec(
              e.message ?? "",
            ) ?? /^The Vault could not be read \(([a-z_]+(?:\.[a-z_]+)*)\)\.$/.exec(e.message ?? ""))?.[1]
          : undefined;
      // a picked model nothing can serve: the words name the model and what can run (model-fallback.ts noModelWords), a fixed sentence of Vyre's own
      const detail =
        e.code === "engine.model_unavailable" ||
        e.code === "engine.no_model_picked" ||
        e.code === "engine.no_model" ||
        e.code === "engine.policy_model" ||
        e.code === AI_PAUSED ||
        e.code === "engine.spend_limit"
          ? e.message && safeReason(e.code, e.message)
          : undefined;
      // how the engine process ended, when it says (an exit code or a signal): a number is no secret, and it is what a person reads out to get help
      // the account whose sign-in is missing (its Vault handle, no secret), so the chat's button opens that account
      const named =
        e.code === "engine.signin_missing" || e.code === "engine.signin_unopenable"
          ? /\[account ([\w.-]{1,60})\]/.exec(e.message ?? "")?.[1]
          : undefined;
      const needsSignin =
        e.code === "engine.signin_missing" ||
        e.code === "engine.signin_unopenable" ||
        e.code === "provider.auth_failed" ||
        e.code === "engine.cli_unusable";
      const account = needsSignin
        ? (named ??
          (e.account?.ref && /^[\w.#-]{1,60}$/.test(e.account.ref) ? e.account.ref.replace(/^#/, "") : undefined))
        : undefined;
      // which account failed and what kind it is, so the card names it and sends the person to that account
      const accountKind =
        needsSignin && e.account && (e.account.kind === "api_key" || e.account.kind === "subscription")
          ? e.account.kind
          : undefined;
      const accountName =
        needsSignin && typeof e.account?.name === "string"
          ? e.account.name.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80)
          : "";
      const providerId =
        needsSignin && typeof e.account?.providerId === "string" && /^[\w-]{1,80}$/.test(e.account.providerId)
          ? e.account.providerId
          : undefined;
      // the same plain reasons the connect card shows (engine.providers.list, cliTrouble): the program is not on this computer, or its sign-in needs doing again
      const cliProgram = e.account
        ? ({ claude_code: "claude", codex: "codex", grok: "grok" } as Record<string, string>)[e.account.driver]
        : undefined;
      const trouble =
        e.code === "engine.cli_unusable" && cliProgram
          ? { program: cliProgram, missing: findProgram(cliProgram) === null }
          : undefined;
      const exit =
        e.code === "engine.cli_error"
          ? /(?:exited|exit(?:ed)? with|code) (?:code )?(-?\d{1,3})\b|signal (SIG[A-Z]+)/i.exec(e.message ?? "")
          : null;
      // a server setup cause in the engine's own words (the sandbox could not start, the image is not there): a fixed word, never the text, so the card can say it will keep failing until fixed
      const why = e.code === "engine.cli_error" ? serverCause(e.message ?? "") : undefined;
      // any other reason, said in Vyre's words (said.ts); absent when the engine gave none, and only then may the card say so
      const said = e.code === "engine.cli_error" && why === undefined ? engineSaid(e.message) : undefined;
      return {
        type: "turn_status",
        v: 1,
        data: {
          state: "failed",
          turnId: e.turnId,
          code: e.code,
          // the next step the card says when none of its buttons does it
          step: stepsFor(e.code)[0]!.label,
          // a try made from an earlier one says which, so the chat keeps one card for one message
          ...(retryOf(e.turnId) ? { retryOf: retryOf(e.turnId) } : {}),
          ...(why ? { why } : {}),
          ...(said ? { said } : {}),
          ...(detail ? { detail } : {}),
          ...(program ? { program } : {}),
          ...(setup ? { setup } : {}),
          ...(reason ? { reason } : {}),
          ...(exit ? { exit: exit[1] ?? exit[2] } : {}),
          ...(e.code === "provider.rate_limited" && typeof e.resetsAt === "number" && Number.isFinite(e.resetsAt)
            ? { resetsAt: Math.trunc(e.resetsAt) }
            : {}),
          ...(e.waits === undefined ? {} : { waits: e.waits }),
          ...(e.refused ? { refused: true } : {}),
          ...(account ? { account } : {}),
          ...(accountKind ? { accountKind } : {}),
          ...(accountName !== "" ? { accountName } : {}),
          ...(providerId ? { providerId } : {}),
          ...(trouble ? { cli: trouble.program, cliMissing: trouble.missing } : {}),
        },
      };
    }
    return {
      type: "turn_status",
      v: 1,
      data: {
        state: "cancelled",
        turnId: e.turnId,
        ...(e.type === "turn.cancelled" && e.reason ? { reason: e.reason } : {}),
        ...(e.type === "turn.cancelled" && e.stoppedBy ? { stoppedBy: e.stoppedBy } : {}),
      },
    };
  };

  const onEngine = (e: EngineEvent): void => {
    switch (e.type) {
      case "turn.queued":
        return;
      case "turn.started": {
        // from the saved row, not from turn.queued: a turn that waited through a restart keeps its label
        const row = engine?.queue(e.threadId).find((q) => q.qseq === e.qseq);
        turns.set(e.turnId, { routineOwner: row?.routine === true ? e.asker : null });
        askerOf.set(e.threadId, e.asker);
        askerOfTurn.set(e.turnId, e.asker);
        if (askerOfTurn.size > 2000) askerOfTurn.delete(askerOfTurn.keys().next().value as string); // bounded: oldest turn first
        writing.set(e.turnId, { threadId: e.threadId, agentId: e.agentId });
        const triggerId = row?.messageId ?? undefined;
        emit({
          kind: "start",
          threadId: e.threadId,
          turnId: e.turnId,
          agentId: e.agentId,
          asker: e.asker,
          ...(triggerId ? { triggerId } : {}),
        });
        return;
      }
      case "turn.completed": {
        const seg = live.get(e.turnId) ?? { blocks: [], text: "", mentions: 0 };
        const routineOwner = turns.get(e.turnId)?.routineOwner ?? null;
        live.delete(e.turnId);
        turns.delete(e.turnId);
        writing.delete(e.turnId);
        emit({ kind: "end", threadId: e.threadId, turnId: e.turnId, agentId: e.agentId, state: "done" });
        // what the turn started (a task, a Run, a file...) goes under its reply as cards, one group
        seg.blocks.push(...workBlocks(e.turnId), ...workBlocks(sessionWorkKey(e.threadId, e.agentId)));
        // a poked agent's reply carries the quiet line "Poked by <person>"
        const by = pokedBy.get(`${e.threadId}:${e.agentId}`);
        if (by !== undefined) {
          pokedBy.delete(`${e.threadId}:${e.agentId}`);
          seg.blocks.push({ type: "poked", v: 1, data: { by, agentId: e.agentId } });
        }
        // how long the whole turn took (thinking and writing too), for "Worked for 14s" under the reply
        if (seg.t0 !== undefined) {
          const last = [...seg.blocks].reverse().find((x) => x.type === "tool_result" || x.type === "tool_call");
          if (last)
            last.data = {
              ...(last.data as Record<string, unknown>),
              turnSecs: Math.max(0, Math.round(((o.now ?? Date.now)() - seg.t0) / 1000)),
            };
        }
        if (seg.text !== "" || seg.mentions > 0) {
          ready.set(`${e.threadId}:${e.agentId}`, { ...seg, routineOwner, turnId: e.turnId }); // the engine stores the reply right after this event; message.received below posts it
        } else if (seg.blocks.length > 0) {
          enqueuePost(
            e.threadId,
            e.agentId,
            {
              threadId: e.threadId,
              body: "",
              blocks: seg.blocks,
              mentions: askerMention(e.threadId, e.agentId, e.turnId),
              clientId: brgId(),
              ends: { as: "done" },
              ...(routineOwner ? { via: { routineOwner } } : {}),
            },
            e.turnId,
            true,
            checked(e.threadId, e.agentId, "", e.turnId, seg.blocks),
          );
        } else {
          emit({ kind: "final", threadId: e.threadId, turnId: e.turnId, agentId: e.agentId, messageId: null });
        }
        return;
      }
      case "turn.failed":
      case "turn.cancelled":
      case "turn.waiting": {
        if (e.type === "turn.waiting" && e.reason === "hop_limit") {
          // an agent's mention of another was cut at the hand-off limit: said in the chat once, and logged with the depth, so a drop is never silent
          warn("an agent's hand-off was cut at the hop limit", {
            threadId: e.threadId,
            messageId: e.messageId,
            depth: e.depth ?? null,
          });
          const who =
            engine?.agents(e.threadId).find((a) => a.mode === "lead")?.id ?? engine?.agents(e.threadId)[0]?.id;
          if (who)
            enqueuePost(
              e.threadId,
              who,
              {
                threadId: e.threadId,
                body: "",
                blocks: [
                  {
                    type: "turn_status",
                    v: 1,
                    data: { state: "note", text: "Stopped passing this on after 3 hand-offs between agents." },
                  },
                ],
                mentions: [],
                clientId: brgId(),
              },
              "",
            );
          return;
        }
        if (e.type === "turn.waiting" && e.reason !== "approval") return;
        // a turn a dead host left has no turn.started here: who it ran for comes with the event, so the agent can still say so in the chat
        if ((e.type === "turn.failed" || e.type === "turn.cancelled") && e.asker) {
          askerOf.set(e.threadId, e.asker);
          askerOfTurn.set(e.turnId, e.asker);
        }
        if (e.type === "turn.failed")
          warn("a turn failed", {
            threadId: e.threadId,
            turnId: e.turnId,
            agentId: e.agentId,
            code: e.code,
            // the engine's program can quote a private file or mail, and the log has other readers: its words are not written down
            ...(e.message
              ? {
                  why:
                    e.code === "engine.cli_error"
                      ? (serverCause(e.message) ?? engineSaid(e.message) ?? "no reason given")
                      : scrub(safeReason(e.code, e.message)),
                }
              : {}),
          });
        const parked = e.type === "turn.waiting";
        // a full AI plan: the work goes on by itself, and the chat hears that once
        const held = e.type === "turn.failed" && e.waits !== undefined;
        const quiet = e.type === "turn.failed" && held && e.quiet === true;
        if (!parked && !held) pokedBy.delete(`${e.threadId}:${e.agentId}`); // a poke that failed or was stopped does not mark a later reply
        const seg = live.get(e.turnId);
        const routineOwner = turns.get(e.turnId)?.routineOwner ?? null;
        if (!parked) {
          live.delete(e.turnId);
          turns.delete(e.turnId);
        }
        const blocks = [
          ...(seg?.blocks ?? []),
          ...workBlocks(e.turnId),
          ...workBlocks(sessionWorkKey(e.threadId, e.agentId)),
          ...(quiet ? [] : [status(e)]),
        ];
        writing.delete(e.turnId);
        // the job went to a thread of its own: this turn leaves nothing in the main chat
        const moved = e.type === "turn.cancelled" && e.reason === OWN_THREAD;
        emit({
          kind: "end",
          threadId: e.threadId,
          turnId: e.turnId,
          agentId: e.agentId,
          state: held
            ? "waiting"
            : e.type === "turn.failed"
              ? "failed"
              : e.type === "turn.cancelled"
                ? "cancelled"
                : "waiting",
          ...(e.type === "turn.failed" ? { code: e.code } : {}),
          ...(parked ? { parked } : {}),
        });
        if (moved) {
          emit({ kind: "final", threadId: e.threadId, turnId: e.turnId, agentId: e.agentId, messageId: null });
          return;
        }
        const asked = askerFor(e.threadId, e.turnId);
        if ((parked || held) && asked !== undefined) carryReads(e.threadId, e.agentId, asked);
        const wrote = seg ? endWords(seg) : "";
        const words = checked(e.threadId, e.agentId, wrote, e.turnId, blocks);
        if (blocks.length === 0 && wrote === "") {
          emit({ kind: "final", threadId: e.threadId, turnId: e.turnId, agentId: e.agentId, messageId: null });
          return;
        }
        enqueuePost(
          e.threadId,
          e.agentId,
          {
            threadId: e.threadId,
            body: wrote,
            blocks,
            mentions: askerMention(e.threadId, e.agentId, e.turnId),
            clientId: brgId(),
            ...(e.type === "turn.failed" && !held ? { ends: { as: "failed" as const } } : {}),
            ...(routineOwner ? { via: { routineOwner } } : {}),
          },
          e.turnId,
          false,
          words,
          !parked && !held,
        );
        // an approval asked inside a thread rises to the chat the thread answers for: one quiet line there that opens the thread (the Island shows the approval itself)
        const up = parked ? homeOf.get(e.threadId) : undefined;
        // a helper's approval never waits in its own thread, where nobody looks (gate blocker, 12 Nov): the same approval card goes to the chat the person asked in, from the helper, with
        // Allow, Always allow and Deny; the task is the same one Needs you holds, so answering either answers both and the helper goes on (or reports back that it could not)
        const lead = parked && !up ? helperOf.get(e.threadId) : undefined;
        if (lead && e.type === "turn.waiting")
          enqueuePost(
            lead,
            e.agentId,
            {
              threadId: lead,
              body: "",
              blocks: [status(e), { type: "from_thread", v: 1, data: { threadId: e.threadId, messageId: "" } }],
              mentions: askerMention(e.threadId, e.agentId, e.turnId),
              clientId: brgId(),
            },
            e.turnId, // whose turn it is: an agent posts only for a person
          );
        if (up)
          enqueuePost(
            up,
            e.agentId,
            {
              threadId: up,
              body: "",
              blocks: [
                { type: "turn_status", v: 1, data: { state: "note", text: "needs your OK" } },
                { type: "from_thread", v: 1, data: { threadId: e.threadId, messageId: "" } },
              ],
              mentions: [],
              clientId: brgId(),
            },
            e.turnId, // whose turn it is: an agent posts only for a person
          );
        return;
      }
      case "message.received": {
        if (e.authorId.startsWith("usr_") || !engine) return;
        const r = ready.get(`${e.threadId}:${e.authorId}`);
        const msg = engine.messages(e.threadId).find((m) => m.id === e.messageId);
        if (!msg || msg.author.kind !== "agent") return;
        // only a turn's own reply is posted from here; an agent message that chat already holds (a crew card, a brief, a tool's post) is not a reply to send again
        if (!r) return;
        ready.delete(`${e.threadId}:${e.authorId}`);
        // words already posted before a card are not said again
        const said = [r.posted ?? "", r.before ?? ""].find((w) => w !== "" && msg.body.startsWith(w)) ?? "";
        const body = dropProgress(said !== "" ? msg.body.slice(said.length).replace(/^\s+/, "") : msg.body, r.text, r.cuts ?? []);
        enqueuePost(
          e.threadId,
          e.authorId,
          {
            threadId: e.threadId,
            body,
            blocks: HELD_BACK.has(body) ? noCards(r.blocks) : r.line === undefined ? r.blocks : [...r.blocks, noteBlock(r.line)],
            mentions: [
              ...msg.mentions,
              ...[
                ...askerMention(e.threadId, e.authorId, r?.turnId),
                // a morning check that found something down names its owner, which is what notifies them
                ...(r.routineOwner && needsOwner(msg.body) ? [{ kind: "person" as const, id: r.routineOwner }] : []),
              ].filter(
                (m) => !msg.mentions.some((x) => x.id === m.id),
              ),
            ],
            clientId: msg.id,
            ends: { as: "done", ...lastWords(r, body) },
            ...(r?.routineOwner ? { via: { routineOwner: r.routineOwner } } : {}),
          },
          r?.turnId,
          true,
        );
        return;
      }
      default:
        return;
    }
  };

  /** Chats that hold a web page the Gate has no mark for: thread -> the tool that read it. No turn runs there until the mark is down. */
  const unmarked = new Map<string, string>();
  /** `own`: the name is one of a command line engine's own tool calls (agent/src/drivers/cli/session.ts), not a Vyre call by an API model. */
  async function bringsIn(name: string, own: unknown, input: TurnInput): Promise<boolean> {
    if (NATIVE_OUTSIDE.has(name)) return true;
    if (NATIVE_SHELLS.has(name)) return o.shellOnline ? o.shellOnline({ threadId: input.threadId, agentId: input.agent.id, asker: input.asker }) : true;
    return own === true && engineToolBringsIn(name);
  }

  /** The vendor reads the page itself, so the read cannot be held back. A mark that fails stops the turn: with no mark, the page's words could send or spend (kernel law 6). */
  async function markWebRead(s: EngineSession, input: TurnInput, source: string): Promise<void> {
    if (!o.callAs) return;
    try {
      await o.callAs("gate.taint.mark", { threads: [input.threadId], source }, input.asker);
      unmarked.delete(input.threadId);
    } catch (e) {
      unmarked.set(input.threadId, source);
      warn("outside words could not be marked, so its turn was stopped", {
        threadId: input.threadId,
        error: e instanceof Error ? e.message : String(e),
      });
      s.cancel().catch((err: unknown) =>
        warn("a stopped turn could not be cancelled at its engine", {
          threadId: input.threadId,
          error: err instanceof Error ? err.message : String(err),
        }),
      );
      throw new Error("Something from the internet could not be read safely, so this stopped. Send your message again in a moment.");
    }
  }

  function wrap(s: EngineSession, asked?: string): EngineSession {
    // the API model's calls of this session that are running, so their end is said when the engine hands the result back
    const calls = new Map<string, { threadId: string; turnId: string; agentId: string; name: string; at: number }>();
    const sendToolResult = (id: string, result: { ok: boolean; content: unknown }): unknown => {
      const c = calls.get(id);
      if (c) {
        calls.delete(id);
        // the saved reply keeps the step, so "Worked 3s · 1 step" shows under it as under a CLI model's reply: the name and how long, never what the call touched
        const seg = live.get(c.turnId);
        if (seg) delete seg.asked;
        const took = Math.max(0, (o.now ?? Date.now)() - c.at);
        seg?.blocks.push({
          type: "tool_result",
          v: 1,
          data: {
            id,
            name: c.name,
            ok: result.ok,
            ...refOf(result.content),
            secs: Math.max(0, Math.round(took / 1000)),
            ms: took,
          },
        });
        emit({
          kind: "step",
          threadId: c.threadId,
          turnId: c.turnId,
          agentId: c.agentId,
          phase: "result",
          id,
          ...(c.name ? { name: c.name } : {}),
          ok: result.ok,
        });
      }
      return s.sendToolResult(id, result as never);
    };
    let writing: Segment | undefined;
    const inject = (m: StoredMessage): void => {
      if (writing && isCheckNote(m)) {
        writing.from = writing.text.length;
        writing.before = writing.posted ?? "";
        delete writing.posted;
      }
      s.inject(m);
    };
    const send = (input: TurnInput): AsyncIterable<DriverEvent> =>
      (async function* () {
        const seg: Segment = { blocks: [], text: "", mentions: 0, t0: (o.now ?? Date.now)(), calls: new Map() };
        // a watched session says which model really runs; otherwise it is the one asked for, or the one swapped to
        const runs = (s as { model?: string }).model ?? asked;
        if (runs) seg.model = runs;
        let afterBlock = false;
        /** a step was taken since the last words, reported as a block or as a call */
        let afterStep = false;
        // does anyone besides the asker read this chat? Then the saved steps name only what happened, never what it touched (a file's name, the counts of a command's output): F51. A chat nobody
        // else reads (a private Assistant's) keeps them. A chat that cannot be read counts as shared.
        const shared = o.callAs
          ? await chatAudience((cap, inp) => o.callAs!(cap, inp, input.asker), input.threadId).then(
              (a) => othersRead(a, input.asker),
              () => true,
            )
          : true;
        const owed = unmarked.get(input.threadId);
        if (owed !== undefined) await markWebRead(s, input, owed);
        live.set(input.turnId, seg);
        writing = seg;
        // asked again after every call and at most once a second while it writes: access can end in the middle of a turn
        const held = (): boolean => {
          const now = (o.now ?? Date.now)();
          if (seg.held || (seg.asked !== undefined && now - seg.asked < 1000)) return seg.held === true;
          seg.asked = now;
          seg.held = shutTo(input.threadId, input.agent.id, input.asker);
          return seg.held;
        };
        const subCalls = new Map<string, string>(); // a subagent's own calls: id -> tool name
        for await (const ev of s.send(input)) {
          if (ev.type === "tool_call" || (ev.type === "block" && ev.kind === "tool_result")) delete seg.asked;
          // a line a subagent of the engine works through (its call carries the id of the Agent call that started it): told to the crew rows and the live line, never kept in the reply's own trail
          if (
            ev.type === "block" &&
            (ev.kind === "tool_call" || ev.kind === "tool_input" || ev.kind === "tool_result") &&
            typeof (ev.payload as { parent?: unknown } | null)?.parent === "string" &&
            (ev.payload as { parent: string }).parent !== ""
          ) {
            const p = ev.payload as {
              id?: unknown;
              name?: unknown;
              detail?: unknown;
              ok?: unknown;
              parent: string;
              said?: unknown;
              usage?: unknown;
            };
            const id = typeof p.id === "string" ? p.id : "";
            if (
              id !== "" &&
              ev.kind === "tool_input" &&
              (typeof p.said === "string" || (p.usage && typeof p.usage === "object"))
            ) {
              emit({
                kind: "sub",
                threadId: input.threadId,
                turnId: input.turnId,
                agentId: input.agent.id,
                id,
                parent: p.parent,
                ...(typeof p.said === "string" && !held() ? { said: p.said } : {}),
                ...(p.usage && typeof p.usage === "object" ? { usage: p.usage as never } : {}),
              });
            } else if (id !== "") {
              if (ev.kind === "tool_call" && typeof p.name === "string") {
                subCalls.set(id, p.name);
                if (await bringsIn(p.name, (p as { own?: unknown }).own, input)) await markWebRead(s, input, p.name);
              }
              const name = subCalls.get(id);
              emit({
                kind: "step",
                threadId: input.threadId,
                turnId: input.turnId,
                agentId: input.agent.id,
                phase: ev.kind === "tool_call" ? "call" : ev.kind === "tool_input" ? "input" : "result",
                id,
                parent: p.parent,
                asker: input.asker,
                ...(name ? { name } : {}),
                ...(typeof p.detail === "string" && ev.kind === "tool_input" && !held() ? { detail: p.detail } : {}),
                ...(ev.kind === "tool_result" && typeof p.ok === "boolean" ? { ok: p.ok } : {}),
              });
              if (ev.kind === "tool_result") subCalls.delete(id);
            }
            yield ev;
            continue;
          }
          if (ev.type === "text") {
            // words that come after a tool call are a new paragraph, not a continuation of the sentence before it
            const t =
              (afterBlock || seg.from === seg.text.length) && ev.text !== "" && seg.text !== "" && !/\s$/.test(seg.text) && !/^\s/.test(ev.text)
                ? `\n\n${ev.text}`
                : ev.text;
            if (afterStep && ev.text !== "") {
              seg.closing = seg.text.length;
              (seg.cuts ??= []).push(seg.text.length);
              afterStep = false;
            }
            if (ev.text !== "") afterBlock = false;
            const at = seg.text.length;
            seg.text += t;
            // once the turn has read something, what it writes may rest on what not everyone here may open: live, it goes to the asker only (gap 6); the checked answer is posted for all
            if (hasShown(input.threadId, input.agent.id, input.asker)) seg.private = true;
            if (ev.text !== "" && !held())
              emit({
                kind: "delta",
                threadId: input.threadId,
                turnId: input.turnId,
                agentId: input.agent.id,
                text: t,
                at,
                ...(seg.private ? { asker: input.asker, privately: true } : {}),
              });
            if (t !== ev.text) {
              yield { ...ev, text: t };
              continue;
            }
          } else if (ev.type === "tool_call") {
            afterStep = true;
            // an API model's call is an event of its own, not a block (the engine runs it and hands the result back through sendToolResult): it is the row's step all the same, in plain
            // words (stepWords at read time), and its end is said when the result goes back (lead, 12 Nov 2026: a running helper showed only "Working")
            const name = typeof ev.name === "string" ? ev.name : "";
            if (ev.id !== "") {
              const at = (o.now ?? Date.now)();
              seg.calls?.set(ev.id, { name, at });
              seg.step = { id: ev.id, name };
              calls.set(ev.id, {
                threadId: input.threadId,
                turnId: input.turnId,
                agentId: input.agent.id,
                name,
                at,
              });
              seg.blocks.push({ type: "tool_call", v: 1, data: { id: ev.id, name, at } });
              // a card the tool is about to post (a plan, a question) comes after the words that lead up to it: the words so far go out as their own message first, before the tool runs
              const lead = seg.text.slice(seg.from ?? 0).trimStart();
              if (CARD_TOOLS.has(name) && lead.trim() !== "") {
                const askerNow = askerFor(input.threadId, input.turnId);
                try {
                  const v = await checked(input.threadId, input.agent.id, lead, input.turnId);
                  await o.postAs(input.agent.id, {
                    threadId: input.threadId,
                    body: v?.body ?? lead,
                    blocks: [],
                    mentions: [],
                    clientId: brgId(),
                    ...(askerNow ? { actingFor: askerNow } : {}),
                  });
                  seg.posted = (seg.posted ?? "") + lead;
                  seg.text = "";
                  delete seg.from;
                  delete seg.closing;
                  delete seg.cuts;
                } catch (e) {
                  warn("the words before a card were not posted first", {
                    threadId: input.threadId,
                    error: e instanceof Error ? e.message : String(e),
                  });
                }
              }
              emit({
                kind: "step",
                threadId: input.threadId,
                turnId: input.turnId,
                agentId: input.agent.id,
                phase: "call",
                id: ev.id,
                ...(name ? { name } : {}),
              });
            }
          } else if (ev.type === "thinking") {
            if (ev.text !== "" && !held())
              emit({
                kind: "thinking",
                threadId: input.threadId,
                turnId: input.turnId,
                agentId: input.agent.id,
                text: ev.text,
                asker: input.asker,
              });
          } else if (ev.type === "block" && ev.kind === "tool_input") {
            // what a call touches goes to the live line only, over the same gated link as the words: it is never saved with the reply
            const p = (ev.payload ?? {}) as { id?: unknown; detail?: unknown };
            // the task line of a subagent is the asker's alone (F51): it goes out in the asker-only substeps frame, is not the live line's detail for everyone, and is not saved on the call, which every reader of the reply sees
            const agentCall =
              typeof p.id === "string" && /^(Agent|Task)$/.test(seg.calls?.get(p.id)?.name ?? "") ? p.id : "";
            if (agentCall !== "") {
              if (typeof p.detail === "string" && p.detail !== "" && !held())
                emit({
                  kind: "step",
                  threadId: input.threadId,
                  turnId: input.turnId,
                  agentId: input.agent.id,
                  phase: "input",
                  id: agentCall,
                  parent: agentCall,
                  title: true,
                  asker: input.asker,
                  detail: p.detail,
                });
            } else {
              if (seg.step && seg.step.id === p.id && typeof p.detail === "string" && p.detail !== "")
                seg.step.detail = p.detail;
              if (typeof p.id === "string" && typeof p.detail === "string" && p.detail !== "" && !held())
                emit({
                  kind: "step",
                  threadId: input.threadId,
                  turnId: input.turnId,
                  agentId: input.agent.id,
                  phase: "input",
                  id: p.id,
                  detail: p.detail,
                });
            }
            const call =
              typeof p.id === "string" && typeof p.detail === "string" && p.detail !== "" && agentCall === ""
                ? seg.blocks.find((x) => x.type === "tool_call" && (x.data as { id?: unknown }).id === p.id)
                : undefined;
            // an id of ours in what the call was given is the thing it touched: a press on the step opens it (stepsFor keeps it from everyone but the asker)
            const ref = typeof p.detail === "string" ? OUR_THING.exec(p.detail)?.[0] : undefined;
            if (ref && !shared && !held()) {
              const named = seg.blocks.find((x) => x.type === "tool_call" && (x.data as { id?: unknown }).id === p.id);
              if (named) named.data = { ...(named.data as Record<string, unknown>), ref };
            }
            // only the file's name is kept with a file step, so a finished helper can say "Edited dark-mode.txt"; the path and the rest of the input stay on the live line
            const nm = String((call?.data as { name?: unknown } | undefined)?.name ?? "");
            if (
              call &&
              /^(Read|Edit|Write|MultiEdit|NotebookEdit|files_read|files_create|files_write)/i.test(nm) &&
              fileBase(String(p.detail)) !== "" &&
              !shared &&
              !held()
            )
              call.data = { ...(call.data as Record<string, unknown>), label: fileBase(String(p.detail)) };
          } else if (ev.type === "block") {
            afterBlock = true;
            afterStep = true;
            const p = (ev.payload ?? {}) as { id?: unknown; name?: unknown; ok?: unknown; own?: unknown };
            const id = typeof p.id === "string" ? p.id : "";
            const now = (o.now ?? Date.now)();
            let data: Record<string, unknown> = ev.payload ?? {};
            if (ev.kind === "tool_call" && id !== "") {
              const name = typeof p.name === "string" ? p.name : "";
              seg.calls?.set(id, { name, at: now });
              seg.step = { id, name };
              // the engine's own tools never pass the Gate: the words they bring in stop outward acts all the same
              if (await bringsIn(name, p.own, input)) await markWebRead(s, input, name);
              emit({
                kind: "step",
                threadId: input.threadId,
                turnId: input.turnId,
                agentId: input.agent.id,
                phase: "call",
                id,
                ...(name ? { name } : {}),
              });
            } else if (ev.kind === "tool_result" && id !== "") {
              const call = seg.calls?.get(id);
              // the step stays as the latest one until the next call: a helper that is thinking between calls still shows what it did last (the helper rows and the Island read it)
              // only the summary lines of a shell command's output travel with the step (a test run says how many passed and which failed); the output itself is never kept in the chat
              const said =
                typeof (p as { detail?: unknown }).detail === "string" && call && SHELL_STEP.test(call.name) && !held()
                  ? testLines((p as { detail: string }).detail)
                  : "";
              emit({
                kind: "step",
                threadId: input.threadId,
                turnId: input.turnId,
                agentId: input.agent.id,
                phase: "result",
                id,
                ...(call?.name ? { name: call.name } : {}),
                ...(typeof p.ok === "boolean" ? { ok: p.ok } : {}),
                ...((p as { launched?: unknown }).launched === true ? { launched: true } : {}),
                ...((p as { launched?: unknown }).launched === true &&
                typeof (p as { title?: unknown }).title === "string" &&
                !held()
                  ? { detail: (p as { title: string }).title }
                  : said !== ""
                    ? { detail: said }
                    : {}),
                // what a subagent returned is for its crew row; the reply keeps only that it ran
                ...(call && /^(Agent|Task)$/.test(call.name) && typeof (p as { result?: unknown }).result === "string" && !held()
                  ? { result: (p as { result: string }).result }
                  : {}),
              });
              if (typeof (p as { result?: unknown }).result === "string") {
                const { result: _gone, ...rest } = data as Record<string, unknown>;
                data = rest;
              }
              if (typeof (p as { title?: unknown }).title === "string") {
                const { title: _t, ...rest } = data as Record<string, unknown>;
                data = rest;
              }
              if (typeof (p as { detail?: unknown }).detail === "string") {
                const { detail: _drop, ...rest } = data as Record<string, unknown>;
                data = rest;
              }
              if (call)
                data = { ...data, name: call.name, ms: Math.max(0, now - call.at), secs: Math.max(0, Math.round((now - call.at) / 1000)) };
              // a test run keeps its counts on its call ("1 passing, 1 failing"): the summary lines themselves are not saved
              if (said !== "" && testCounts(said) !== "" && !shared) {
                const blk = seg.blocks.find((x) => x.type === "tool_call" && (x.data as { id?: unknown }).id === id);
                if (blk) blk.data = { ...(blk.data as Record<string, unknown>), ran: testCounts(said) };
              }
            }
            seg.blocks.push({ type: ev.kind, v: 1, data: ev.kind === "tool_call" ? { ...data, at: now } : data });
          } else if (ev.type === "done") {
            // The engine routes the reply with the mentions the driver ends on: a reply addressed to the asker (a reviewer's verdict) names them, so it reaches them and no agent answers it.
            const aimed = o.addressAsker?.(input.threadId, input.agent.id)
              ? [{ kind: "person" as const, id: input.asker }]
              : [];
            const mentions = [
              ...(ev.mentions ?? []),
              ...aimed.filter((m) => !(ev.mentions ?? []).some((x) => x.id === m.id)),
            ];
            seg.mentions = mentions.length;
            yield mentions.length > 0 ? { ...ev, mentions } : ev;
            continue;
          }
          yield ev;
        }
      })();
    return new Proxy(s, {
      get(target, prop) {
        if (prop === "send") return send;
        if (prop === "sendToolResult") return sendToolResult;
        if (prop === "inject") return inject;
        const v = Reflect.get(target, prop, target) as unknown;
        return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(target) : v;
      },
    });
  }

  type ThreadGet = OpenGet & { thread: { scopeId?: string; parentThreadId?: string } };
  type Row = {
    messageId: string;
    threadSeq?: number;
    author: { kind: string; id: string };
    createdAt?: number;
    /** the agent that wrote it, when an automation posted it in the author's name */ filledBy?: string;
    body: string;
    depth?: number;
    replyTo?: string;
    attachments?: string[];
    blocks?: Array<{ type: string; data?: unknown }>;
  };

  /**
   * What a message points at, as plain lines after its words, so the agent sees the files and links the person sent: "[Attached: brief.docx (file fil_1)]", "[Linked: Rivera Holdings (record rec_2)]".
   * A file the asker cannot name (gone, not theirs) is listed by id only. Chat keeps the words as typed; only the engine's copy carries these lines.
   */
  async function pointers(read: (cap: string, input: unknown) => Promise<unknown>, m: Row): Promise<string> {
    const lines: string[] = [];
    for (const id of (m.attachments ?? []).slice(0, 20)) {
      let name = "";
      try {
        name = String(((await read("files.get", { fileId: id })) as { file?: { name?: unknown } }).file?.name ?? "");
      } catch {
        /* listed by id */
      }
      lines.push(attachedLine(id, name)); // the engine reads the ids back from these lines (agent/src/turn-engine/attached.ts)
    }
    for (const b of m.blocks ?? []) {
      if (b.type !== "refs" || typeof b.data !== "object" || b.data === null) continue;
      const refs = (b.data as { refs?: unknown }).refs;
      if (!Array.isArray(refs)) continue;
      for (const r of refs.slice(0, 20)) {
        const x = r as { kind?: unknown; id?: unknown; title?: unknown };
        if (typeof x.kind === "string" && typeof x.id === "string")
          lines.push(`[Linked: ${typeof x.title === "string" ? x.title : x.id} (${x.kind} ${x.id})]`);
      }
    }
    return lines.length === 0 ? "" : `\n\n${lines.join("\n")}`;
  }

  /** A read of the chat for this message: as its person author when the host gave us a way to, else with the consumer's own ctx. */
  const reader = (
    ctx: EngineCtx,
    authorId: string,
    threadId?: string,
  ): ((cap: string, input: unknown) => Promise<unknown>) => {
    if (!o.callAs) return (cap, input) => ctx.call(cap, input);
    if (authorId.startsWith("usr_")) return (cap, input) => o.callAs!(cap, input, authorId);
    // An agent speaks for the person it works for, and a private chat opens only to its people: read as the last person who spoke in the thread (an agent that mentions another agent, a reviewer asked).
    const person =
      threadId === undefined
        ? undefined
        : (
            ctx.db.all(
              "SELECT author_id FROM engine_messages WHERE thread_id = ? AND author_kind = 'person' ORDER BY thread_seq DESC LIMIT 1",
              threadId,
            )[0] as { author_id?: string } | undefined
          )?.author_id;
    return person ? (cap, input) => o.callAs!(cap, input, person) : (cap, input) => ctx.call(cap, input);
  };

  /** Threads whose last open failed because the thread could not be read (not because it has no agents): the skip says so, so a log never calls an unreadable chat an empty one. */
  const unreadable = new Set<string>();
  async function open(
    ctx: EngineCtx,
    threadId: string,
    skipId: string,
    authorId: string,
    /** the reader is not the one who wrote (an agent speaking for a person): that person not seeing the chat is no fault, so it is not warned about */
    forAnother = false,
  ): Promise<boolean> {
    unreadable.delete(threadId);
    const read = reader(ctx, authorId, threadId);
    if (!engine) return false;
    if (opened.has(threadId)) return true;
    let got: ThreadGet;
    try {
      got = (await read("threads.get", { threadId })) as ThreadGet;
    } catch (e) {
      // not "no agents": the thread could not be read at all (a private chat the calling principal is not in, a thread that is gone). Say so, with the trace, instead of skipping in silence.
      unreadable.add(threadId);
      if (forAnother) return false;
      ctx.log.warn("the bridge could not read the thread, so no turn runs for its message", {
        traceId: ctx.trace.traceId,
        threadId,
        code: (e as { error?: { code?: string } })?.error?.code ?? "unknown",
        error: e instanceof Error ? e.message : String(e),
      });
      return false;
    }
    // a helper works in a thread of its own that no person has open: what it waits on is shown in the chat that started it
    if (
      got.thread.kind === "helper" &&
      typeof got.thread.parentThreadId === "string" &&
      got.thread.parentThreadId !== ""
    )
      {
      // a helper of a helper: the card goes all the way up, to the chat a person has open
      const above: { thread?: Record<string, unknown> } = await read("threads.get", { threadId: got.thread.parentThreadId }).then(
        (r) => r as { thread?: Record<string, unknown> },
        () => ({}),
      );
      const up = above.thread?.["kind"] === "helper" ? above.thread["parentThreadId"] : undefined;
      helperOf.set(threadId, typeof up === "string" && up !== "" ? up : got.thread.parentThreadId);
    }
    // so is what a job waits on in its own thread beside a person's own chat with an agent; a thread of a shared chat says nothing outside itself
    if (got.thread.kind === "thread" && typeof got.thread.parentThreadId === "string" && got.thread.parentThreadId !== "") {
      // a chat above that cannot be read is nobody's own chat: the card then stays in the job's thread
      const above: { thread?: Record<string, unknown> } = await read("threads.get", { threadId: got.thread.parentThreadId }).then(
        (r) => r as { thread?: Record<string, unknown> },
        () => ({}),
      );
      if (isOwnChat(above.thread, authorId)) helperOf.set(threadId, got.thread.parentThreadId);
    }
    // and what waits in a thread started with New thread, beside their one chat with that agent
    const only = got.thread.agents.length === 1 ? got.thread.agents[0] : undefined;
    if (got.thread.kind === "chat" && only && isOwnChat(got.thread, authorId)) {
      // no list, or no one chat: the card then stays in the thread
      const beside: { main?: string } = await read("threads.list_with_state", { agentId: only.agentId, limit: 1, withLine: false }).then(
        (r) => r as { main?: string },
        () => ({}),
      );
      if (beside.main && beside.main !== threadId) helperOf.set(threadId, beside.main);
    }
    if (got.thread.agents.length === 0) return false; // nobody to run; the thread opens on the first message after an agent joins
    // the same thread recovery and control calls build (thread-open.ts): the agent's own model when the chat pins none, its name, settings, outside flag, the task lead, personal
    const built = await engineThreadOf({
      threadId,
      got: got as unknown as OpenGet,
      read,
      // asked as the person who wrote (a private assistant or outside agent is its person's alone: the service is refused it on every turn, and so never learns its model or that it runs outside)
      agentInfo: (agentId) =>
        read("agents.get", { agentId }).then(
          (r) => (r as { agent?: { model?: string; runtime?: string } } | null)?.agent ?? null,
        ),
      saved: (agentId) => {
        try {
          return stateOf(ctx, threadId, agentId);
        } catch {
          return null;
        }
      },
    });
    const store = sqlMessages(ctx.db, ctx.now);
    if (store.recent(threadId, 1).length === 0) {
      // First time this host sees the thread: copy the window the agent will read as history, oldest first, under chat's own ids.
      const list = (await read("chat.messages.list", { threadId, limit: HISTORY })) as { messages: Row[] };
      // only what came before this message: a message that arrived after it has its own event coming, and copying it now would make that event read "known" and the message never reach an agent
      const upto = list.messages.find((r) => r.messageId === skipId)?.threadSeq ?? Number.MAX_SAFE_INTEGER;
      for (const r of [...list.messages].sort((a, b) => (a.threadSeq ?? 0) - (b.threadSeq ?? 0))) {
        if (r.messageId === skipId || (r.threadSeq ?? 0) > upto || store.get(r.messageId)) continue;
        const body = r.body + (await pointers(read, r));
        withMessageId(r.messageId, () =>
          store.append({
            id: r.messageId,
            threadId,
            author: wordsOf(r),
            mentions: [],
            depth: r.depth ?? 0,
            body,
          }),
        );
      }
    }
    try {
      engine.openThread(built);
      // Rewind: what a person went back over stays hidden from the agents after a restart
      for (const r of ctx.db.all(
        "SELECT after_seq, upto_seq FROM engine_rewind WHERE thread_id = ? ORDER BY at",
        threadId,
      ) as Row[])
        engine.hide(
          threadId,
          Number((r as Record<string, unknown>)["after_seq"]),
          Number((r as Record<string, unknown>)["upto_seq"]),
        );
    } catch (e) {
      if (!(e instanceof RangeError) || !/already open/.test(e.message)) throw e;
      engine.reloadMessages(threadId); // opened before its messages were copied here (a model picked before the first question)
    }
    opened.add(threadId);
    return true;
  }

  async function onReceived(
    ctx: EngineCtx,
    p: Record<string, unknown>,
    device?: string,
    outsider?: boolean,
  ): Promise<{ skipped?: string; receivedAs?: string[] }> {
    const messageId = str(p["messageId"]);
    /** where the message lives; the turn runs here too, unless the chat sends agents to reply in a thread under it (below) */
    const home = str(p["threadId"]);
    let threadId = home;
    if (!engine) return { skipped: "engine_not_running" };
    if (messageId === "" || threadId === "") return { skipped: "no_ids" };
    if (messageId.startsWith(BRIDGE_PREFIX)) return { skipped: "own_post" };
    // a copy of a thread message into its chat ("Also post to the chat") is for reading, not for answering: the thread already woke whoever it was for
    if (p["copy"] === true) return { skipped: "copy" };
    // sent while no agent was in the chat: this can be read late, and an agent added since was not there to be asked
    // one exception: the writer's own Assistant, called by name, is theirs to ask even where no agent is yet
    let alone: string | undefined;
    if (p["nobodyHere"] === true) {
      const by = (p["author"] ?? {}) as { kind?: string; id?: string };
      if (by.kind === "person" && by.id && p["poke"] === undefined)
        alone = await calledAssistant((cap, input) => ctx.call(cap, input), by.id, (p["mentions"] ?? []) as RouteMention[]).catch((e: unknown) => {
          warn("the bridge could not ask whose Assistant was called", { threadId: home, messageId, error: e instanceof Error ? e.message : String(e) });
          return undefined;
        });
      if (alone === undefined) return { skipped: "no_agents" };
    }
    // a poke of an outside agent went to its own queue when it was made (threads.poke): nothing runs here for it
    if ((p["poke"] as { outside?: unknown } | undefined)?.outside === true) return { skipped: "poke_outside" };
    // the computer the person is using (step 1 of where a turn runs): the device their message came from
    const sender = (p["author"] ?? {}) as { kind?: string; id?: string };
    if (device && sender.kind === "person" && typeof sender.id === "string") {
      try {
        setUsing(ctx.db, threadId, sender.id, device, ctx.now());
      } catch {
        /* where it was sent from is a hint, never a reason to drop the message */
      }
    }
    // a guest's mention is delivered to the channel as a plain mention and starts no turn, with one quiet line the first time
    if (sender.kind === "person" && typeof sender.id === "string" && outsider === true) {
      const named = (Array.isArray(p["mentions"]) ? (p["mentions"] as Array<{ kind?: string; id?: string }>) : []).find(
        (m) => m.kind === "agent" && typeof m.id === "string",
      );
      if (named?.id) await sayGuestLine(threadId, named.id, sender.id);
      return { skipped: "guest" };
    }
    const store = sqlMessages(ctx.db, ctx.now);
    if (store.get(messageId)) return { skipped: "known" }; // the engine stored it: its own reply echoing back, or a replay
    const a = (p["author"] ?? {}) as { kind?: string; id?: string };
    // an agent's message is read as the person it speaks for when the event says so (the first brief of a crew teammate: nobody has spoken in its thread yet)
    const readAs = str(p["actingFor"]).startsWith("usr_") ? str(p["actingFor"]) : str(a.id);
    // the first line of a task's thread is its brief (the AI step posts it as the person who started the task): the task's own baton wakes the agent that holds it, so the brief wakes nobody a second time
    // (an AI step's brief starts "## Goal"; a person's own first words in a task's thread are a message like any other)
    if (Number(p["threadSeq"]) === 1 && a.kind === "person") {
      try {
        const first = (await reader(ctx, readAs, threadId)("chat.message.get", { threadId, messageId })) as {
          message?: { body?: string };
        };
        if (
          /^## Goal\n/.test(String(first.message?.body ?? "")) &&
          ((await reader(ctx, readAs, threadId)("threads.get", { threadId })) as { thread?: { scopeType?: string } })
            .thread?.scopeType === "task"
        )
          return { skipped: "task_brief" };
      } catch {
        /* not readable: route it as any message */
      }
    }
    // an agent that speaks for a person writes in chats that person may not be in (an agent's message to someone else, sent for its person): reading as that person is refused there, and that is not a fault. Nothing routes it,
    // as before, and it is not logged as a problem.
    const forAnother = a.kind === "agent" && readAs !== str(a.id);
    // nobody is in the chat but the Assistant was called: a channel answers in a reply thread, so the channel itself stays without agents; any other chat takes it in to listen
    let bare = false;
    if (alone !== undefined) {
      const as = reader(ctx, readAs, home);
      const { thread } = (await as("threads.get", { threadId: home })) as { thread: { agentRepliesInThreads?: boolean; parentThreadId?: string } };
      bare = thread.agentRepliesInThreads === true && thread.parentThreadId === undefined;
      if (!bare) await as("threads.add_agent", { threadId: home, agentId: alone, mode: "listen" });
    }
    if (!bare && !(await open(ctx, threadId, messageId, readAs, forAnother))) {
      const left = unreadable.delete(threadId);
      // not a problem, but not silent either: an agent's mention of another agent in a chat its person is not in is dropped here, and this is the trace of it (no words of the message)
      if (left && forAnother)
        ctx.log.debug?.("the bridge left an agent's message alone: the person it speaks for is not in the chat", {
          traceId: ctx.trace.traceId,
          threadId,
          messageId,
          author: str(a.id),
          speaksFor: readAs,
          reason: "speaker_not_in_thread",
        });
      return { skipped: left ? (forAnother ? "speaker_not_in_thread" : "thread_unreadable") : "no_agents" };
    }
    if (store.get(messageId)) return { skipped: "known" };
    const got = (await reader(ctx, readAs, threadId)("chat.message.get", { threadId: home, messageId })) as {
      message: Row;
    };
    const authorId = str(a.id) || got.message.author.id;
    // the chat may let Vyre pick who answers words that name nobody (pick-who.ts). Asked before anything is done with the message: while the model thinks, it is left whole for later
    const picked = bare
      ? null
      : await askPick(ctx, reader(ctx, authorId, home), clock, o.asAsker, {
          ...(o.pickTimeoutMs ? { timeoutMs: o.pickTimeoutMs } : {}),
          ...{ event: p, messageId, threadId: home, writer: authorId, outsider, text: got.message.body, replyTo: got.message.replyTo, mentions: (p["mentions"] ?? []) as RouteMention[] },
          filled: a.kind === "person" && got.message.filledBy !== undefined,
          engineLead: engine.agents(home).some((x) => x.mode === "lead"),
          asks: picks.asks,
          closed: () => closed,
        });
    if (picked === "picking") return { skipped: "picking" };
    const note = await pointers(reader(ctx, readAs, threadId), got.message);
    let grantArgs: Record<string, unknown> | undefined;
    // kept for engine.turn.asked_by: a turn is asked by a person only through a message they typed (the same flag the Gate reads below), never a poke or a line posted in their name. An answer they
    // pressed is kept apart: it is theirs, but not their words, so it only lets a question reach them
    const kept = a.kind !== "person" ? undefined : p["typed"] === true ? "engine_typed_message" : p["pressed"] === true ? "engine_pressed_message" : undefined;
    if (kept) {
      ctx.db.run(`INSERT OR IGNORE INTO ${kept} (message_id, thread_id, at) VALUES (?, ?, ?)`, messageId, threadId, ctx.now());
      if (p["typed"] === true && p["card"] === true) ctx.db.run("UPDATE engine_typed_message SET card = 1 WHERE message_id = ?", messageId);
      if (p["pressed"] === true && p["ownAnswer"] === true) ctx.db.run("UPDATE engine_pressed_message SET own = 1 WHERE message_id = ?", messageId);
      // bounded: a row is only ever read for a turn that is running or queued now, so rows older than a week are dropped, at most 200 at a time with each new one
      ctx.db.run(`DELETE FROM ${kept} WHERE message_id IN (SELECT message_id FROM ${kept} WHERE at < ? LIMIT 200)`, ctx.now() - TYPED_KEEP_MS);
    }
    // written by an agent: whose word that is, is the word of the turn it wrote it in, as the server stamped the call
    keepWord(ctx.db, { id: messageId, threadId }, p["writtenIn"] as InTurn | undefined, ctx.now());
    // a message step of an automation: the server worked out whose word it is
    handWord(ctx.db, { id: messageId, threadId, author: a.kind === "person" ? authorId : "" }, p["word"] as (Omit<Word, "look"> & { look?: boolean }) | undefined, ctx.now());
    pruneWords(ctx.db, ctx.now());
    // a job typed on Home, now in its own thread: its words were read on Home already, and what they asked for goes along. Read again they would be a second order
    const from = p["jobOf"] as { threadId: string; messageId: string } | undefined;
    if (from) {
      try {
        await reader(ctx, authorId, threadId)("gate.grants.ask", { threadId, messageId: from.messageId, asked: [], movedFrom: from.threadId });
      } catch (e) {
        warn("what a message on Home asked for did not go along to its job, so outward acts will ask", {
          threadId,
          messageId,
          error: e instanceof Error ? e.message : String(e),
        });
      }
    }
    let keyed: Named | undefined;
    // The only door for "asked this turn": the words a person typed, read here before the turn starts. Never the pointers, never an agent's post, never a line the server posted in a person's name.
    if (a.kind === "person" && p["typed"] === true && !from) {
      try {
        const ask = reader(ctx, authorId, threadId);
        // what the agent last said, when this is a plain yes to it: the yes opens that one kind of act, once. Every message since the agent's last reply counts as asked, so a second one with no words does not undo the first.
        // Home does not show the chat, so words typed there answer no offer in it and take up no order from before them. Nor do words below a fresh line (chat.talk) reach above it.
        let lastAgent: { body: string; at: number } | undefined;
        let since: number | undefined;
        if (p["onHome"] === true) since = got.message.createdAt === undefined ? undefined : got.message.createdAt - 1;
        else try {
          const { first } = (await ctx.call("chat.talk", { threadId, messageId })) as { first?: string };
          const recent = (
            (await ask("chat.messages.list", { threadId, limit: 30 })) as {
              messages: Row[];
            }
          ).messages;
          // a first message that is not among these is older than all of them
          const opens = first === undefined || first === messageId ? undefined : recent.find((r) => r.messageId === first);
          const from = first === messageId ? got.message.threadSeq : opens?.threadSeq;
          const before = [...recent]
            .filter(
              (r) =>
                (r.threadSeq ?? 0) >= (from ?? 0) &&
                (r.threadSeq ?? 0) < (got.message.threadSeq ?? Number.MAX_SAFE_INTEGER) && r.author.kind === "agent",
            )
            .sort((x, y) => (y.threadSeq ?? 0) - (x.threadSeq ?? 0))[0];
          if (before) lastAgent = { body: before.body, at: before.createdAt ?? 0 };
          // no reply yet in this talk: its own orders stand, from its first message on
          since = lastAgent ? lastAgent.at : opens?.createdAt === undefined ? undefined : opens.createdAt - 1;
        } catch (e) {
          // the person's own words still count; a plain yes answers nothing
          warn("what the agent last said in this talk could not be read, so a plain yes to it opens nothing", {
            threadId,
            messageId,
            error: e instanceof Error ? e.message : String(e),
          });
        }
        // a yes to one message is no yes to another: an answer is read against the message it answers, not against the newest
        let offer = lastAgent?.body;
        if (got.message.replyTo) {
          try {
            const { message: to } = (await ask("chat.message.get", { threadId: home, messageId: got.message.replyTo })) as { message: Row };
            offer = to.author.kind === "agent" ? to.body : undefined;
          } catch {
            offer = undefined; // the message it answers is gone: a yes to it opens nothing
          }
        }
        const own = askedIn(str(got.message.body));
        const yes =
          offer !== undefined && isGoAhead(str(got.message.body))
            ? proposedIn(offer).filter((p) => !own.some((o) => o.act === p.act))
            : [];
        const asks = await withTeammates(ask, [...own, ...yes]);
        // an answer to another message, or one with a file, says more than its words: no yes to open a task is read from it
        const alone = !got.message.replyTo && (got.message.attachments ?? []).length === 0;
        const forms =
          alone && formAsked(str(got.message.body))
            ? ((await ask("vault.requests.list", { state: "waiting", threadId, limit: 100 })) as { requests: { id: string; loginHere?: boolean }[] }).requests.filter((r) => r.loginHere).map((r) => r.id)
            : [];
        grantArgs = {
          messageId,
          asked: alone ? withLetter(str(got.message.body), await withFiling(ask, threadId, str(got.message.body), asks), forms) : asks,
          links: linksIn(str(got.message.body)),
          stopped: stoppedIn(str(got.message.body)),
          named: namedIn(str(got.message.body)),
          changes: changedIn(str(got.message.body)),
          ends: endsIn(str(got.message.body)),
          ...takesBack(str(got.message.body), p["main"] === true),
          ...(since !== undefined && since > 0 ? { since } : {}),
          ...(p["main"] === true ? { waiting: waitingOnHome(sqlQueue(ctx.db, ctx.now).list(threadId)) } : {}),
          ...(p["card"] === true ? { card: true } : {}),
        };
        await ask("gate.grants.ask", { threadId, ...grantArgs });
      } catch (e) {
        warn("the request in a message was not read, so outward acts will ask", {
          threadId,
          messageId,
          error: e instanceof Error ? e.message : String(e),
        });
      }
    }
    // a key they named is a key they gave
    keyed = await lookNamed(reader(ctx, authorId, threadId), str(got.message.body), { person: a.kind === "person", event: p, relayed: !!from }, (error) => warn("a key named in a message was not looked up, so it was not given", { threadId, messageId, error }));
    // an option the agent offered, pressed: it asks for nothing, but it ends what the person asked before it, as any next message does
    if (a.kind === "person" && p["pressed"] === true) {
      grantArgs = { messageId, asked: [], ends: endsIn(str(got.message.body)), ...takesBack(str(got.message.body), p["main"] === true), pressed: true };
      await reader(ctx, authorId, threadId)("gate.grants.ask", { threadId, ...grantArgs });
    }
    const mentions = ((p["mentions"] ?? []) as RouteMention[]).map((m) => ({ kind: m.kind, id: m.id }));
    // a reply to a person is for that person: the engine routes it past the lead
    let replyToPerson: string | undefined;
    if (got.message.replyTo && a.kind === "person") {
      // for an agent that is working and gets this message in the middle: read as the person who wrote it, the only one whose turn it can join
      const asWriter = reader(ctx, authorId, threadId);
      let to: Row | undefined;
      const text = await answeredMessages(
        [{ id: messageId, threadId, threadSeq: 0, author: { kind: "person", id: authorId }, mentions: [], depth: 0, body: str(got.message.body) }],
        [home],
        async (t, id) => {
          try {
            const { message } = (await asWriter("chat.message.get", { threadId: t, messageId: id })) as { message: Row };
            if (id !== messageId) to = message;
            return message;
          } catch {
            return undefined; // gone, or not theirs to read: it is not told
          }
        },
        (id) => id,
        one,
      );
      if (text !== "" && to) noteAnswered(messageId, { agentId: to.author.id, text });
    }
    if (got.message.replyTo) {
      try {
        const parent = (
          (await reader(
            ctx,
            readAs,
            threadId,
          )("chat.message.get", { threadId: home, messageId: got.message.replyTo })) as { message: Row }
        ).message.author;
        if (parent.kind === "person") replyToPerson = parent.id;
      } catch {
        /* the message it answers is gone: an ordinary message */
      }
    }
    const eng = engine;
    // an agent wrote this into an automation that speaks in a person's name: it is nobody's own words, and wakes nobody unless it names an agent
    const filled = a.kind === "person" && got.message.filledBy !== undefined;
    const quiet = filled && p["poke"] === undefined && !mentions.some((m) => m.kind === "agent");
    if (picked) mentions.push({ kind: "agent", id: picked.agentId });
    // an agent added to the chat after it was opened here (a Space agent @mentioned in a chat between people joins as a listener) is not yet known to the engine: read the chat's line-up once and let
    // the engine know the ones this message names, so the mention reaches them
    const named = mentions.filter((m) => m.kind === "agent").map((m) => m.id);
    // a person speaking to all the agents ("both of you") reaches every agent in the chat, so each must be known to the engine, listeners added since included
    const toAll = a.kind !== "agent" && ALL_AGENTS.test(got.message.body);
    const poke =
      typeof (p["poke"] as { agentId?: unknown } | undefined)?.agentId === "string"
        ? (p["poke"] as { agentId: string; by?: string })
        : undefined;
    // How and when each agent answers (Listening, topics, hours) is the chat's to change at any time: the engine's copy is made current before the message is routed, whenever the chat has any of it or it changed
    const known = new Set(bare ? [] : eng.agents(threadId).map((a) => a.id)); // a bare chat is not open in the engine
    const placed = seated.get(threadId);
    if (!bare && (named.length > 0 || toAll || poke !== undefined || dirty.has(threadId) || withSettings.has(threadId))) {
      dirty.delete(threadId);
      seated.delete(threadId);
      try {
        const now = (await reader(ctx, readAs, threadId)("threads.get", { threadId })) as ThreadGet;
        withSettings.delete(threadId);
        for (const a of now.thread.agents) {
          if (Object.keys(settingsOf(a)).length > 0) withSettings.add(threadId);
          // who leads was picked in the chat: the engine follows. A thread under a chat answers as its chat does (below), so its own list does not decide.
          const picked = placed?.has(a.agentId) === true && now.thread.parentThreadId === undefined;
          if (known.has(a.agentId)) {
            eng.setSettings(threadId, a.agentId, settingsOf(a));
            if (picked) eng.setMode(threadId, a.agentId, a.mode);
            continue;
          }
          const leads = picked && a.mode === "lead";
          if (!leads && !toAll && !named.includes(a.agentId) && a.agentId !== poke?.agentId) continue;
          eng.engage(threadId, {
            id: a.agentId,
            mode: a.mode,
            ...(a.model ? { model: a.model } : {}),
            ...(a.accountRef ? { accountRef: a.accountRef } : {}),
            ...((await runsOutside(ctx, a.agentId)) ? { outside: true } : {}),
            ...settingsOf(a),
          });
          if (leads) eng.setMode(threadId, a.agentId, "lead"); // engage alone never takes the lead from another
        }
      } catch (e) {
        dirty.add(threadId); // not read: the next message reads it
        if (placed) seated.set(threadId, new Set([...placed, ...(seated.get(threadId) ?? [])]));
        ctx.log.warn("the bridge could not read who joined the chat", {
          traceId: ctx.trace.traceId,
          threadId,
          error: e instanceof Error ? e.message : String(e),
        });
      }
    }
    // a person named in the message is spoken to only if they are in the chat: read who is, now, so someone added since the thread opened counts
    let people: string[] | undefined;
    if (mentions.some((m) => m.kind === "person") || got.message.replyTo) {
      try {
        people = peopleOf((await reader(ctx, authorId, threadId)("threads.get", { threadId })) as ThreadGet);
      } catch {
        /* the people the thread opened with stand */
      }
    }
    // where the speaker is, for agents set to answer only inside hours
    let minutes: number | undefined;
    if (a.kind === "person" && !bare && eng.agents(threadId).some((x) => x.when === "hours")) {
      minutes = await minutesFor(clock, reader(ctx, authorId, threadId), authorId);
    }
    // a poke: the agent answers now, from the last 12 messages, and its reply says who poked it. It reads further back with chat_history_page.
    if (poke !== undefined && poke.by) pokedBy.set(`${threadId}:${poke.agentId}`, poke.by);
    // Where agents reply in threads (a project or channel main chat): a person's ask that an agent will answer is answered in the thread under that message, made if it is not there. The main chat keeps the ask
    // and the thread's own footer. An ask made inside a thread is already in one and is answered there. A poke and a Job's line are not asks.
    if (a.kind === "person" && !quiet && poke === undefined && p["job"] !== true) {
      try {
        const g = (await reader(ctx, authorId, home)("threads.get", { threadId: home })) as ThreadGet & {
          thread: { agentRepliesInThreads?: boolean; parentThreadId?: string; projectId?: string };
        };
        // the writer's own Assistant, called in a chat it is not in: a channel brings it into the one reply thread; a project chat answers in itself, so it joins there to listen, as it does for a message naming nobody
        const homeAgents = () => (opened.has(home) ? eng.agents(home) : []);
        let own = await calledAssistant((cap, input) => ctx.call(cap, input), authorId, mentions).catch((e: unknown) => {
          warn("the bridge could not ask whose Assistant was called", { threadId: home, messageId, error: e instanceof Error ? e.message : String(e) });
          return undefined;
        });
        if (own !== undefined && homeAgents().some((x) => x.id === own)) own = undefined;
        if (own !== undefined && g.thread.projectId !== undefined && g.thread.parentThreadId === undefined && g.thread.agentRepliesInThreads !== true) {
          await reader(ctx, authorId, home)("threads.add_agent", { threadId: home, agentId: own, mode: "listen" });
          if (!eng.agents(home).some((x) => x.id === own)) eng.engage(home, { id: own, mode: "listen" });
        }
        if (
          (g.thread.kind === "channel" || g.thread.kind === "chat") &&
          g.thread.agentRepliesInThreads === true &&
          g.thread.parentThreadId === undefined
        ) {
          const would = routeOf(
            // the Assistant that comes into the thread counts: it may be the only one called
            { agents: own === undefined ? homeAgents() : [...homeAgents(), { id: own, mode: "listen" as const }], kind: g.thread.kind, ...(people ? { people } : {}) },
            {
              author: { kind: "person", id: authorId },
              mentions,
              depth: 0,
              replyToPerson,
              text: got.message.body,
              ...(minutes === undefined ? {} : { minutes }),
            },
          );
          if (would.responders.length > 0) {
            const made = (await reader(ctx, authorId, home)("chat.thread", { threadId: home, messageId })) as {
              thread: { threadId: string };
            };
            if (own !== undefined) await reader(ctx, authorId, made.thread.threadId)("threads.add_agent", { threadId: made.thread.threadId, agentId: own, mode: "listen" });
            if (await open(ctx, made.thread.threadId, messageId, authorId)) {
              threadId = made.thread.threadId;
              homeOf.set(threadId, home);
              if (own !== undefined && !eng.agents(threadId).some((x) => x.id === own)) eng.engage(threadId, { id: own, mode: "listen" });
              // the thread answers as the chat does: who leads there is who leads in the chat, as the engine holds it now
              const inThread = new Set(eng.agents(threadId).map((x) => x.id));
              for (const ag of homeAgents())
                if (inThread.has(ag.id) && eng.agents(threadId).find((x) => x.id === ag.id)?.mode !== ag.mode)
                  eng.setMode(threadId, ag.id, ag.mode);
              // what the person asked in words opens the same acts in the thread where the turn runs
              if (grantArgs) await reader(ctx, authorId, home)("gate.grants.ask", { threadId, ...grantArgs });
            }
          }
        }
      } catch (e) {
        ctx.log.warn("the bridge could not open the thread for the reply, so the agent answers in the chat", {
          traceId: ctx.trace.traceId,
          threadId: home,
          error: e instanceof Error ? e.message : String(e),
        });
      }
    }
    if (bare && threadId === home) return { skipped: "no_agents" }; // the reply thread could not be made
    // an agent that an automation's words name works for the person whose automation it is, who did not say them: as a Job's line, so a daily one is no hand-off between agents that is cut off after a few
    const job = p["job"] === true ? str(p["actingFor"]) || authorId : filled ? authorId : undefined;
    // an agent's post speaks for the person it acted for (chat.post's actingFor): a turn it sets off runs for that person, never for the chat's starter; with nobody behind it, it runs for no one
    const speaksFor = a.kind === "agent" && str(p["actingFor"]).startsWith("usr_") ? str(p["actingFor"]) : undefined;
    // a helper's or teammate's result while others of the crew still work: it is kept in the chat, and nobody is woken. The lead answers once, when the last one is back (owner, 4 Nov 2026).
    // a helper told to wait for others (chat.helper.start dependsOn) is not woken until each of them is done: its brief is kept, its node stands queued meanwhile
    const waitState = await helperWaiting(ctx, threadId, readAs);
    // one whose dependency did not finish is kept too, and never woken
    const hold =
      waitState !== "free" ||
      (a.kind === "agent"
        ? await othersStillWorking(
            ctx,
            readAs,
            threadId,
            (got.message as { blocks?: Array<{ type?: string; data?: unknown }> }).blocks,
          )
        : false);
    const res = withMessageId(messageId, () =>
      eng.receive({
        ...(hold || quiet ? { hold: true } : {}),
        threadId,
        // a line of the server's own that wakes an agent for someone (chat.waiting_line) is nobody's own words: the turn runs for that person (job), and they are not taken to have said it
        author: filled ? { kind: "agent", id: AUTOMATION } : { kind: a.kind === "agent" || (job && isHostService({ kind: str(a.kind), id: authorId })) ? "agent" : "person", id: authorId },
        mentions,
        depth: Number(p["depth"] ?? 0),
        body: got.message.body + note + (poke ? POKE_NOTE : ""),
        replyToPerson,
        ...(people ? { people } : {}),
        ...(job ? { job } : {}),
        ...(speaksFor ? { asker: speaksFor } : {}),
        ...(poke ? { poke: { agentId: poke.agentId, by: poke.by ?? authorId } } : {}),
        ...(minutes === undefined ? {} : { minutes }),
        ...(p["home"] === true ? { about: HOME } : from ? { about: jobAbout(from.threadId, from.messageId) } : {}),
      }),
      got.message.createdAt,
    );
    // before anything else is waited for, so the turn this message wakes already has them
    await giveNamed(ctx.db, keyed, { thread: home, person: authorId, woken: mentions.length > 0 && mentions.every((m) => m.kind !== "agent") ? [] : [...mentions.filter((m) => m.kind === "agent").map((m) => m.id), ...res.responders.filter((r) => r.startsWith("agt_"))], now: ctx.now() }, reader(ctx, authorId, threadId),
      async (agent, seed, text) => o.postAs(agent, { actingFor: authorId, threadId, body: "", mentions: [], clientId: await lineId(seed), blocks: [{ type: "turn_status", v: 1, data: { state: "note", text } }] } as never),
      (error) => warn("the line about a named key could not be shown", { threadId, error }));
    // held: look again shortly, because the last two helpers can end together and each sees the other still working; the lead is woken once, for the latest held result, when nobody works any more
    // kept in the chat; one that waited for work that did not finish is looked at slowly (a Retry of that work puts it back to waiting, and it then starts when that is done)
    if (quiet) return { receivedAs: [] }; // nothing waits on it
    if (waitState !== "free") scheduleWaitRelease(ctx, threadId, readAs, res.messageId, 0, waitState === "dead");
    else if (hold) scheduleRelease(ctx, threadId, readAs, res.messageId);
    else if (res.responders.length > 0) heldNow.delete(threadId); // this message wakes the lead itself, with the held results already in the chat
    // the person said go in the thread of a task assigned to them, and an agent answers: the task is theirs to do through it, so it moves to Doing and says who is on it for them
    if (a.kind === "person" && !filled && res.responders.length > 0) {
      try {
        const g = (await reader(ctx, authorId, threadId)("threads.get", { threadId })) as {
          thread: { scopeType?: string; scopeId?: string };
        };
        if (g.thread.scopeType === "task" && typeof g.thread.scopeId === "string") {
          const taskId = g.thread.scopeId;
          for (const agent of res.responders.filter((r) => r.startsWith("agt_")).slice(0, 1))
            await reader(ctx, authorId, threadId)("tasks.agent_on_it", { taskId, agentId: agent });
        }
      } catch {
        /* not a task of theirs, or already moving: the agent's own work goes on */
      }
    }
    // an agent handed the chat to another: one quiet line shows the chain ("Intake asked Docs")
    if (res.chain) {
      const nameOfAgent = (id: string): string => eng.agents(threadId).find((x) => x.id === id)?.name ?? "an agent";
      const text = `${nameOfAgent(res.chain.from)} asked ${res.chain.to.map(nameOfAgent).join(" and ")}`;
      try {
        await o.postAs(res.chain.from, {
          threadId,
          body: "",
          mentions: [],
          clientId: brgId(),
          blocks: [{ type: "turn_status", v: 1, data: { state: "note", text } }],
          ...(speaksFor ? { actingFor: speaksFor } : {}),
        } as never);
      } catch (e) {
        ctx.log.warn("the hand-off line could not be shown", {
          threadId,
          error: e instanceof Error ? e.message : String(e),
        });
      }
    }
    // the people see who Vyre picked: a quiet line from that agent, before its answer
    if (picked && res.responders.includes(picked.agentId)) {
      try {
        await o.postAs(picked.agentId, pickedLine(authorId, threadId, await lineId(`picked|${messageId}`), picked.name) as never);
      } catch (e) {
        warn("the line about who was picked could not be shown", { threadId, error: e instanceof Error ? e.message : String(e) });
      }
    }
    return { receivedAs: res.responders };
  }

  const clock = o.now ?? Date.now;
  let closed = false;
  const heldNow = new Map<string, string[]>();
  function scheduleRelease(ctx: EngineCtx, threadId: string, readAs: string, messageId: string, tries = 0): void {
    const list = heldNow.get(threadId) ?? [];
    if (tries === 0) heldNow.set(threadId, [...list, messageId]);
    const t = setTimeout(() => {
      void (async () => {
        if (closed) return;
        const mine = heldNow.get(threadId) ?? [];
        if (!mine.includes(messageId) || mine[mine.length - 1] !== messageId) {
          return;
        } // a later held result looks after the wake
        const still = await othersStillWorking(ctx, readAs, threadId, [
          { type: "crew_result", data: { threadId: "" } },
        ]);
        if (still) {
          if (tries < 40) scheduleRelease(ctx, threadId, readAs, messageId, tries + 1);
          return;
        }
        heldNow.delete(threadId);
        try {
          if (engine) engine.wakeHeld(threadId, messageId);
        } catch {
          /* the thread is closed: nothing to wake */
        }
      })();
    }, 1500);
    (t as { unref?: () => void }).unref?.();
  }

  /** "waiting": this thread is a helper whose node is queued behind others that are not done; "dead": one of them did not finish, so it never starts; "free": anything else. */
  const helperChecked = new Set<string>();
  /** The first time a helper thread is heard from: if the helper was told to wait for others (the helper block in the chat that started it names them), its node is made now, queued behind theirs. */
  async function ensureHelperNode(ctx: EngineCtx, threadId: string, readAs: string): Promise<void> {
    if (helperChecked.has(threadId)) return;
    if (helperChecked.size > 2000) helperChecked.delete(helperChecked.values().next().value as string);
    const g = (await reader(ctx, readAs, threadId)("threads.get", { threadId })) as {
      thread?: { kind?: string; starter?: string; title?: string; parentThreadId?: string; parentMessageId?: string };
    };
    const t = g.thread;
    if (!t || t.kind !== "helper" || !t.parentThreadId || !t.parentMessageId) {
      helperChecked.add(threadId);
      return;
    }
    const line = (await reader(
      ctx,
      readAs,
      t.parentThreadId,
    )("chat.message.get", {
      threadId: t.parentThreadId,
      messageId: t.parentMessageId,
    })) as { message?: { blocks?: Array<{ type?: string; data?: Record<string, unknown> }> } };
    const block = line.message?.blocks?.find((b) => b.type === "helper" && b.data?.["helperThreadId"] === threadId);
    const deps = Array.isArray(block?.data?.["dependsOn"]) ? (block!.data!["dependsOn"] as unknown[]).map(String) : [];
    helperChecked.add(threadId);
    const retryOf = typeof block?.data?.["retryOf"] === "string" ? (block.data["retryOf"] as string) : undefined;
    if ((deps.length === 0 && retryOf === undefined) || !t.starter) return;
    await ctx.call("runs.node.start", {
      kind: "helper",
      owner: t.starter,
      threadId,
      parentThread: t.parentThreadId,
      ...(t.title ? { name: t.title } : {}),
      whoKind: "agent",
      whoId: str(block?.data?.["agentId"]),
      ...(deps.length > 0 ? { dependsOnThreads: deps } : {}),
      ...(retryOf !== undefined ? { retriesThread: retryOf } : {}),
      idemKey: `helper:${threadId}`,
    });
  }

  async function helperWaiting(ctx: EngineCtx, threadId: string, readAs = ""): Promise<"waiting" | "dead" | "free"> {
    try {
      await ensureHelperNode(ctx, threadId, readAs);
      const f = (await ctx.call("runs.node.find", { keys: [`helper:${threadId}`] })) as {
        byKey?: Record<string, string>;
      };
      const id = f.byKey?.[`helper:${threadId}`];
      if (!id) return "free";
      const n = (
        (await ctx.call("runs.node.get", { runId: id })) as { node?: { status: string; dependsOn?: string[] } }
      ).node;
      if (!n || n.status !== "queued") return n && (n.status === "failed" || n.status === "stopped") ? "dead" : "free";
      for (const d of n.dependsOn ?? []) {
        const on = ((await ctx.call("runs.node.get", { runId: d })) as { node?: { status: string } }).node;
        if (on && (on.status === "failed" || on.status === "stopped")) return "dead";
        if (!on || on.status !== "succeeded") return "waiting";
      }
      return "free";
    } catch {
      return "free"; // a node that cannot be read holds nobody back
    }
  }

  /** Look again until what it waits for is done, then wake it once. While one of them has not finished well it is not woken, and is looked at every 10 seconds (up to eight hours) in case a Retry brings it back to waiting. */
  function scheduleWaitRelease(
    ctx: EngineCtx,
    threadId: string,
    readAs: string,
    messageId: string,
    tries = 0,
    slow = false,
  ): void {
    const t = setTimeout(
      () => {
        void (async () => {
          if (closed) return;
          const st = await helperWaiting(ctx, threadId, readAs);
          if (st === "waiting" || st === "dead") {
            if (tries < 3000) scheduleWaitRelease(ctx, threadId, readAs, messageId, tries + 1, st === "dead");
            return;
          }
          try {
            if (engine) engine.wakeHeld(threadId, messageId);
          } catch {
            /* the thread is closed: nothing to wake */
          }
        })();
      },
      slow ? 10_000 : 1500,
    );
    (t as { unref?: () => void }).unref?.();
  }

  /** True when the message is a helper's result and another member of the crew is still working or waiting for a person. */
  async function othersStillWorking(
    ctx: EngineCtx,
    readAs: string,
    threadId: string,
    blocks: ReadonlyArray<{ type?: string; data?: unknown }> | undefined,
  ): Promise<boolean> {
    const done = (blocks ?? []).find(
      (b) =>
        (b.type === "helper" && ((b.data ?? {}) as Record<string, unknown>)["status"] !== undefined) ||
        b.type === "crew_result",
    );
    if (!done) return false;
    const own = str(((done.data ?? {}) as Record<string, unknown>)["threadId"]);
    try {
      const c = (await reader(ctx, readAs, threadId)("engine.crew.status", { threadId })) as {
        members: Array<{ id: string; state: string }>;
      };
      return c.members.some((m) => m.id !== own && (m.state === "working" || m.state === "needs_you"));
    } catch {
      return false;
    }
  }

  async function onEdited(
    ctx: EngineCtx,
    p: Record<string, unknown>,
    actor?: string,
  ): Promise<{ skipped?: string; receivedAs?: string[] }> {
    const messageId = str(p["messageId"]),
      threadId = str(p["threadId"]);
    const known = sqlMessages(ctx.db, ctx.now).get(messageId);
    if (!known) return { skipped: "unknown" };
    // an automation's words are nobody's to read as: whoever edited them can
    const read = reader(ctx, known.author.id === AUTOMATION && actor?.startsWith("usr_") ? actor : known.author.id, threadId);
    const got = (await read("chat.message.get", { threadId, messageId })) as { message: Row };
    const body = got.message.body + (await pointers(read, got.message));
    ctx.db.run("UPDATE engine_messages SET body = ? WHERE id = ?", body, messageId);
    // the engine's own session logs read the message as the chat now has it (cli-sessions.ts)
    followEdit(ctx.db, threadId, messageId, body);
    // an edited order is no order: what it asked for and has not gone out yet asks again
    if (known.author.kind === "person") {
      const order = saidOnHomeAs(sqlQueue(ctx.db, ctx.now).list(threadId), messageId) ?? messageId;
      const ask = reader(ctx, known.author.id);
      await ask("gate.grants.ask", { threadId, messageId: order, asked: [], takeBack: true });
      // a "Thanks" can be edited into "Do not send it", and an agent at work never reads an edit: whatever this chat asked for and has not gone out asks again, in the jobs that left it too
      const words = str(got.message.body);
      if (!smallTalk(words)) await ask("gate.grants.ask", { threadId, messageId, asked: [], ends: endsIn(words), callsOff: "here", pressed: true });
    }
    return {};
  }

  const picks = pickArrivals({ handle: (ctx, e) => onReceived(ctx, e.payload, e.device, e.outsider), done: messageHandled, closed: () => closed, warn });

  return {
    attach(e) {
      engine = e;
      closed = false;
      const off = e.subscribe(onEngine);
      // the engine is let go (the daemon is stopping): the looks-again timers of held results stop with it, so none reads a status after the database has closed
      return () => {
        closed = true;
        return off();
      };
    },
    tap: (openSession) => async (spec) => {
      const key = `${spec.threadId}|${spec.agent.id}`;
      if (spec.account?.shared) onSharedKey.add(key);
      else onSharedKey.delete(key);
      return wrap(await openSession(spec), spec.account?.modelFallback?.to ?? spec.agent.model);
    },
    rosterChanged: (threadId, seat) => {
      dirty.add(threadId);
      if (seat) seated.set(threadId, (seated.get(threadId) ?? new Set()).add(seat.agentId));
    },
    onEvent: (ctx, event) =>
      event.name === "message.edited"
        ? onEdited(ctx, event.payload, event.actor)
        : picks.received(ctx, event),
    pickSweep: (ctx) => picks.sweep(ctx),
    addLine(turnId, text) {
      const seg = live.get(turnId);
      if (seg) seg.line = text;
    },
    lineOf: (turnId) => [...ready.values()].find((r) => r.turnId === turnId)?.line,
    writingIn: () => [...new Set([...writing.values()].map((w) => w.threadId))],
    liveTurns(threadId, who) {
      const out: LiveTurnRow[] = [];
      // a turn whose text is the asker's alone for now shows no text to whoever opens the chat mid-turn: its answer arrives checked
      for (const [turnId, w] of writing) {
        if (w.threadId !== threadId) continue;
        const seg = live.get(turnId);
        const asker = askerOfTurn.get(turnId);
        // asked now, not only when the last word came: a turn can sit still while access ends
        const held = seg?.held === true || (asker !== undefined && shutTo(threadId, w.agentId, asker));
        const mine = !held && who !== undefined && who === asker;
        const done = o.soFar?.(turnId);
        out.push({
          turnId,
          agentId: w.agentId,
          text: held || (seg?.private && !mine) ? "" : (seg?.text ?? ""),
          ...(done
            ? {
                elapsed: done.elapsed,
                steps: done.steps.map((s) => ({ ...turnStep(s, mine), name: mine ? s.name : stepClass(s.name) })),
              }
            : {}),
          ...(done && mine && done.thoughts.length > 0 ? { thoughts: [...done.thoughts] } : {}),
          ...(seg?.model ? { model: seg.model } : {}),
          ...(seg?.step ? { step: stepWords(seg.step.name, held ? undefined : seg.step.detail, mine) } : {}),
        });
      }
      return out;
    },
    resend() {
      for (const r of o.outbox?.left() ?? []) send(r.agentId, r.post, r.moreIds, r.turnId || undefined, true);
    },
    async flush() {
      await picks.idle();
      let snap: Array<Promise<void>>;
      do {
        snap = [...chains.values()];
        await Promise.all(snap);
      } while (snap.length !== chains.size || [...chains.values()].some((p, i) => p !== snap[i]));
    },
  };
}

// The bridge that runs on this host, bound at boot like the engine (projections.bindEngine).
let bound: Bridge | null = null;
export function bindBridge(b: Bridge | null): void {
  bound = b;
}

/** The periodic look at messages that wait for a pick. */
export function sweepPicks(ctx: EngineCtx): void {
  bound?.pickSweep(ctx);
}

/** engine.live_turns: the turns being written in a thread the caller can read, with their text so far. */
export async function liveTurns(
  ctx: EngineCtx,
  input: { threadId: string; replies?: boolean },
): Promise<{ turns: LiveTurnRow[] }> {
  await ctx.call("threads.get", { threadId: input.threadId }); // the caller's own access to the thread decides, as for any read of it
  // an agent that works for the person is not the person: it gets what everybody in the chat gets
  const inPerson = ctx.principal.kind === "person" && ctx.actingFor === undefined && ctx.origin !== "engine";
  if (!bound) return { turns: [] };
  const who = inPerson ? ctx.principal.id : undefined;
  const turns = bound.liveTurns(input.threadId, who);
  return { turns: input.replies ? [...turns, ...(await repliesUnder(ctx, bound, input.threadId, who))] : turns };
}

/** The consumer the engine module exports from impl.ts. A host without a running engine skips the event (nothing reads it later; the chat itself is untouched). */
export const bridgeConsumers = {
  /** The agents of a chat changed in the chat (threads.agent_settings.set, add, remove): the next message is routed by the new line-up. */
  "engine.bridge_roster": {
    on: ["thread.updated", "agent.engaged", "agent.disengaged"],
    run: async (ctx: EngineCtx, event: BridgeEvent): Promise<{ skipped?: string }> => {
      const fields = event.payload["fields"];
      const threadId = str(event.payload["threadId"]);
      if (event.name === "thread.updated" && !(Array.isArray(fields) && fields.includes("agents")))
        return { skipped: "not_agents" };
      if (threadId === "") return {};
      const mode = str(event.payload["mode"]);
      const seat = event.name === "agent.engaged" && mode !== "" ? { agentId: str(event.payload["agentId"]), mode } : undefined;
      // the newest choice of a lead is the chat's: one kept here from before must not come back when the chat is opened again
      if (seat?.mode === "lead") forgetModes(ctx, threadId);
      bound?.rosterChanged(threadId, seat);
      return {};
    },
  },
  // a person signed in again (a Vault item was saved or changed): the turns parked on a missing sign-in run once. Whose sign-in is not in the event, and a turn whose account is still missing parks again at once.
  // a message or a whole chat was erased: the subagents of the engine that hung under it go with it (own-subagents.ts)
  "engine.own_subagents_erase": {
    on: ["message.deleted", "thread.erased", "transcripts.purged"],
    run: async (ctx: EngineCtx, event: BridgeEvent): Promise<{ removed: number }> => ({
      removed: eraseOwn(ctx.db, {
        ...(event.name === "transcripts.purged"
          ? {
              messageIds: Array.isArray(event.payload["messageIds"])
                ? (event.payload["messageIds"] as unknown[]).map(String)
                : [],
            }
          : {}),
        ...(event.name === "message.deleted" ? { messageId: str(event.payload["messageId"]) } : {}),
        ...(event.name === "thread.erased" ? { threadId: str(event.payload["threadId"]) } : {}),
      }),
    }),
  },
  // a message deleted, a chat erased or old transcripts purged: the engine's session logs let them go too (cli-sessions.ts followDelete), summaries that held them included
  "engine.session_logs_follow": {
    on: ["message.deleted", "thread.erased", "transcripts.purged"],
    run: async (ctx: EngineCtx, event: BridgeEvent): Promise<{ removed: number }> => {
      if (event.name === "thread.erased")
        return { removed: followDelete(ctx.db, { threadId: str(event.payload["threadId"]) }) };
      const ids =
        event.name === "transcripts.purged"
          ? Array.isArray(event.payload["messageIds"])
            ? (event.payload["messageIds"] as unknown[]).map(String)
            : []
          : [str(event.payload["messageId"])];
      // a delete names its chat: every log of that chat goes, whoever wrote the message; a purge names only messages, and their logs are found by row, summary and author
      const threadId = event.name === "message.deleted" ? str(event.payload["threadId"]) : "";
      return {
        removed: followDelete(ctx.db, {
          messageIds: ids.filter((id) => id !== ""),
          ...(threadId !== "" ? { threadId } : {}),
        }),
      };
    },
  },
  "engine.signin_resume": {
    // a sign-in saved in the Vault, or an AI account connected (provider.added: a pasted key, a subscription sign-in, a Space key) or shared with the Space: a turn waiting for a sign-in goes on
    on: ["vault.item_updated", "vault.item_created", "provider.added", "engine.subscription_share_changed"],
    run: async (
      ctx: EngineCtx,
      event?: { name: string; payload?: Record<string, unknown> },
    ): Promise<{ skipped?: string; resumed?: number }> => {
      // only an event that says an account arrived: a share turned off, a login edit or a token refresh does not (an updated item's kind is read once)
      if (event?.name !== undefined && !(await accountMayHaveArrived(event, kindReader(ctx?.call), { refresh: true })))
        return { skipped: "not_an_account" };
      const e = engineIfBound();
      // what waits for a full AI plan is tried on the new account at the engine's next look (every 5 seconds), not at the old one's time; a sign-in Vyre renewed by itself makes no plan less full
      if (event?.payload?.["refreshed"] !== true)
        ctx.db.run(
          "UPDATE engine_thread_queue SET held_until = ? WHERE state = 'queued' AND held_until > ?",
          ctx.now(),
          ctx.now(),
        );
      return e ? { resumed: e.resumeLocked(undefined, "engine.signin_missing") } : { skipped: "engine_not_running" };
    },
  },
  "engine.budget_resume": {
    // a goal's budget was changed, or the goal ended and no longer holds one: work that waits for it looks again at the engine's next look (every 5 seconds). Work that waits for a full AI plan is left alone.
    on: ["goal.updated", "goal.ended"],
    run: async (ctx: EngineCtx, event: BridgeEvent): Promise<{ skipped?: string; woken?: number }> => {
      const fields = event.payload["fields"];
      if (event.name === "goal.updated" && !(Array.isArray(fields) && fields.includes("budget")))
        return { skipped: "not_the_budget" };
      // a try that is only now being closed still reads as running, though its row waits already
      const r = ctx.db.run(
        `UPDATE engine_thread_queue SET held_until = ? WHERE state = 'queued' AND held_until > ? AND EXISTS (
           SELECT 1 FROM engine_turns t WHERE t.turn_id = engine_thread_queue.turn_id AND (t.state = 'running' OR t.error LIKE ?))`,
        ctx.now(),
        ctx.now(),
        `%"code":"${GOAL_BUDGET}%`, // also work that only waits for its turn at the budget (GOAL_BUDGET_BUSY)
      );
      return { woken: Number(r.changes) };
    },
  },
  "engine.pause_resume": {
    // the pause of all AI was lifted: what it stopped goes on at the engine's next look (every 5 seconds). Work that waits for a full AI plan or a budget is left alone.
    on: ["spend.resumed"],
    run: async (ctx: EngineCtx): Promise<{ woken: number }> => {
      const r = ctx.db.run(
        `UPDATE engine_thread_queue SET held_until = ? WHERE state = 'queued' AND held_until > ? AND EXISTS (
           SELECT 1 FROM engine_turns t WHERE t.turn_id = engine_thread_queue.turn_id AND (t.state = 'running' OR t.error LIKE ?))`,
        ctx.now(),
        ctx.now(),
        `%"code":"${AI_PAUSED}"%`,
      );
      return { woken: Number(r.changes) };
    },
  },
  "engine.bridge": {
    on: ["message.received", "message.edited"],
    // a person who left took their agents along: no message written after that wakes one of them
    after: ["chat.own_agents_out"],
    run: async (ctx: EngineCtx, event: BridgeEvent): Promise<{ skipped?: string; receivedAs?: string[] }> => {
      const res = bound ? await bound.onEvent(ctx, event) : { skipped: "engine_not_running" };
      // a message that did not reach the engine says why, with the trace and the ids (one trace id, clear logs); the ones that did are not logged here
      if (
        res.skipped &&
        res.skipped !== "known" &&
        res.skipped !== "picking" &&
        res.skipped !== "own_post" &&
        res.skipped !== "speaker_not_in_thread"
      ) {
        ctx.log.warn("the engine bridge did not run a turn for a message", {
          traceId: ctx.trace.traceId,
          reason: res.skipped,
          event: event.name,
          threadId: String(event.payload["threadId"] ?? ""),
          messageId: String(event.payload["messageId"] ?? ""),
        });
      }
      return res;
    },
  },
};
