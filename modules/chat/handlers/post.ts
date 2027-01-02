// chat.post and the delivery every message shares (spec 2.5, 3.2, 4.6; ARCH 6.1, 7.2).
//   One message in a thread or channel, numbered by the thread (gap-free), with its hop depth, its blocks and its mentions. The turn engine reads message.received (ids and counts only, never the
//   text) and routes to the lead agent or the @mentioned agents; this module does not start turns. People get message.mentioned, message.direct and thread.replied.
import { readAgentLine } from "../../../lib/run-origin.ts";
import { backAndForth, roundOf } from "./back-and-forth.ts";
import { broughtBack } from "./channel-agent-out.ts";
import { sealCards } from "./record-cards.ts";
import {
  MAX_BLOCKS,
  MAX_BODY,
  MAX_MENTIONS,
  addAgent,
  agentsOf,
  askerOf,
  blockBy,
  channelBy,
  encOf,
  ensure,
  hopLimit,
  insertMessage,
  lastCounted,
  messageBy,
  messageOut,
  mintId,
  raise,
  refOf,
  threadBy,
  together,
} from "../projections.ts";
import { messageAsMe } from "./floor.ts";
import { callKey } from "../call-key.ts";
import { isGoAhead } from "../../../lib/asked.ts";
import { PICKED, isOffered } from "../../../lib/choices.ts";
import { HOST_SERVICE, isForwarded, isHostService, isTenantService, isTrustedService } from "../../../lib/trust.ts";
import { asPerson, canSpeak, carriesAnswer, mayAskInChat, peopleIn, rootOf, seesSpace } from "./may-read.ts";
import { markHomeOrder } from "./home-order.ts";
import { homeResult } from "./home-result.ts";
import { maySayItsName, referenceLine } from "./continue.ts";
import type { ChatCtx, MessageRec, ThreadRec } from "../projections.ts";
import { isReviewLine, reviewerCalled, startReviewer, switchReviewer } from "./reviewer-call.ts";
import { AUTO_OFF, AUTO_ON } from "../../../lib/reviewer.ts";
import { reviewerModel } from "./reviewer-model.ts";
import { unarchiveForMention } from "./archive-state.ts";
import { writersAssistantWhenNobodyLeads } from "./no-lead.ts";
import { saveScreen } from "./screen.ts";
import { approveInChat } from "./agent-dm.ts";
import { followersOf, joinThread } from "./follow.ts";
import { recordMentions } from "./pace.ts";
import { mentionOfAnswered } from "./answered-agent.ts";
import { reopenThread } from "./done.ts";
import { isMainChat } from "./agent-main.ts";
import { namedInReach } from "./named-agents.ts";
import { answersOutsideWords, outsideIn } from "./only-answers.ts";
import { withoutKeys } from "./pasted.ts";

export interface Mention {
  kind: "person" | "agent";
  id: string;
}
export interface PostInput {
  /** From a thread: also put this in the chat the thread hangs in, with a note that it came from the thread. The copy wakes no agent. */
  alsoToChat?: boolean;
  threadId: string;
  body: string;
  blocks?: Array<{ type: string; v: number; data: unknown }>;
  attachments?: string[];
  replyTo?: string;
  mentions?: Mention[];
  via?: { routineOwner: string };
  clientId?: string;
  idempotencyKey?: string;
  /** Where the person sent this from (ScreenContext); kept beside the message for the agent's turn. */
  screen?: unknown;
}

const BLOCK_TYPE = /^[a-z][a-z0-9_]*$/;
/** Blocks that wait for an answer have their own tools (they need a row to answer against); a plain post cannot carry them. */
const OWN_TOOL = new Set(["question", "plan"]);
/** Blocks only the server writes: who an agent's message to a teammate speaks for, a line that carries a teammate's reply back, the state of a message that waits (handlers/agent-dm.ts). */
const SERVER_ONLY = new Set(["cos_note", "on_behalf", "relay", "agent_dm", "note_offer", "hook", "card_answer"]);
/** The mark on a message that only carries a card's answer to the agent: every screen leaves it out, since the card's own line says it. Only Vyre writes it, so typed words can never be hidden this way. */
export const CARD_ANSWER = "card_answer";
/** A line the engine writes for the agent alone, such as a reminder how to hand a task on: people are never shown it (handlers/g24c.ts). */
export const FOR_AGENT = "agent_note";
/** These read as Vyre speaking ("Reviewed by Dana", a helper's or teammate's result, the reviewer's answer), so only the engine's own post carries one: an agent posting a copy of a real one is refused. */
const ENGINE_ONLY = new Set(["turn_status", "helper", "crew_result"]);

/**
 * The one other person in a chat of exactly two people, with or without agents: a person's message there reaches them as message.direct, so a two-person chat with an agent notifies as it did before
 * isDirect counted agents. A chat of three or more people notifies by mention only.
 */
function otherOfTwo(ctx: Pick<ChatCtx, "db">, t: ThreadRec, author: string): string | undefined {
  if (t.kind !== "chat" || t.channelId !== undefined) return undefined;
  const people = peopleIn(ctx, t);
  return people.length === 2 ? people.find((p) => p !== author) : undefined;
}

function cleanMentions(ctx: ChatCtx, raw: Mention[] | undefined): Mention[] {
  const out: Mention[] = [];
  if ((raw?.length ?? 0) > MAX_MENTIONS)
    raise(ctx, "validation.bad_input", `A message can mention at most ${MAX_MENTIONS} people and agents.`);
  for (const m of raw ?? []) {
    const want = m.kind === "agent" ? "agt_" : "usr_";
    if (!m.id.startsWith(want))
      raise(
        ctx,
        "validation.bad_input",
        `That is not ${m.kind === "agent" ? "an agent" : "a person"} you can mention.`,
        { id: m.id },
      );
    if (!out.some((o) => o.kind === m.kind && o.id === m.id)) out.push({ kind: m.kind, id: m.id });
  }
  return out;
}

function cleanBlocks(ctx: ChatCtx, raw: PostInput["blocks"]): Array<Record<string, unknown>> {
  if ((raw?.length ?? 0) > MAX_BLOCKS)
    raise(ctx, "validation.bad_input", `A message can carry at most ${MAX_BLOCKS} blocks.`);
  return (raw ?? []).map((b) => {
    if (!BLOCK_TYPE.test(b.type)) raise(ctx, "validation.bad_input", "That is not a block type.", { type: b.type });
    if (OWN_TOOL.has(b.type))
      raise(
        ctx,
        "validation.bad_input",
        "Questions and plans are made with ask_question and plan_propose, so they can be answered.",
        { type: b.type },
      );
    if (SERVER_ONLY.has(b.type))
      raise(
        ctx,
        "validation.bad_input",
        "That card is written by Vyre itself. Use message_person to write to a teammate for your person.",
        { type: b.type },
      );
    // the job card says what the job is, so only the automation step that wrote the brief may mark a message as one (by module id: an installed app may pick the name "steps-core.x")
    if (b.type === "job_brief" && !(!isForwarded(ctx) && (ctx.depth ?? 0) > 0 && ctx.callerModule === "steps-core"))
      raise(ctx, "validation.bad_input", "That card is written by Vyre itself.", { type: b.type });
    if (b.type === FOR_AGENT && !isHostService(ctx.principal))
      raise(ctx, "validation.bad_input", "That line is written by Vyre itself.", { type: b.type });
    if (ENGINE_ONLY.has(b.type) && !ctx.enginePost)
      raise(ctx, "validation.bad_input", "That line is written by Vyre itself.", { type: b.type });
    return {
      type: b.type,
      v: b.v,
      id: mintId("blk", ctx.now()),
      data: b.type === "link_card" ? inertCard(b.data) : b.data,
      state: "done",
      traceId: ctx.trace.traceId,
    };
  });
}

/**
 * A link card that arrives by chat.post (a person's client, an agent's reply, a tool's output) is words and buttons that only report their key: its buttons lose any capability and input. Only a host handler
 * writes a card whose buttons call something (postLinkCard), because a tap runs that call with the tapper's own rights: a card anyone could write would let anyone make a person's tap do anything.
 */
export function inertCard(data: unknown): unknown {
  if (typeof data !== "object" || data === null || Array.isArray(data)) return data;
  const d = data as Record<string, unknown>;
  if (!Array.isArray(d["actions"])) return d;
  return {
    ...d,
    actions: d["actions"].map((a) => {
      const { cap: _c, input: _i, ...rest } = (a ?? {}) as Record<string, unknown>;
      return rest;
    }),
  };
}

/**
 * THE OWNER ASKED, what counts (lead's ruling, 13 Nov). A turn is asked by a person only through their own act:
 *   counts   a message the person typed; a voice message the person recorded (the app dictates into the composer, so it is typed); a suggestion or canned line the person pressed (typed by the composer);
 *            an ANSWER the person gave on a question or plan card an agent asked (this function).
 *   never    a post made by an MCP client or any tool acting with the person's identity (origin is not user or sync); an edit of an old message (the flag is written once, when the message is first received);
 *            an option an agent offered to press in a reply (pressedOption): those words are the agent's;
 *            a plain Yes or a card answer in a chat that outside words ever came into (only-answers.ts): it answers the agent, and the usual card still comes;
 *            an attachment with no words (it has no words to ask with: nothing in the Gate's request reader matches); anything an agent, an Automation, a module or the server wrote.
 * A card answer is posted inside the answering call (depth 1), so it is not typed by the depth rule. It counts only when the post is the one the answering handler writes: the person is its author, the call
 * began at their own press (origin user or sync), the idempotency key names a card of this chat, and that card is answered, by this same person. An agent, an outside agent, a call that names a card nobody
 * answered, or another person's answer cannot satisfy it; a replayed id returns the stored message and writes no new row.
 */
export function answeredCard(
  ctx: ChatCtx,
  thread: ThreadRec,
  author: { kind: string; id: string },
  key: string | undefined,
): boolean {
  if (author.kind !== "person" || ctx.depth === 0 || typeof key !== "string" || !key.startsWith("answer_"))
    return false;
  const b = blockBy(ctx.db, key.slice("answer_".length));
  return b !== null && b.thread === thread.id && b.state === "done" && b.answeredBy === author.id;
}

/** How far back an offered option is looked for: the old chat keeps the buttons of every reply it shows. */
const OFFERED_IN = 300;

/**
 * The person pressed an option an agent offered. The button says so itself, and for a client that does not, the same words are looked up among what the agents here offered, also in a reply deleted since.
 * A plain yes stays the person's: it says no more than typing it would.
 */
function pressedOption(ctx: ChatCtx, thread: ThreadRec, body: string, key: string | undefined): boolean {
  if (isGoAhead(body)) return false;
  if (key?.startsWith(PICKED)) return true;
  const rows = ctx.db.all(
    "SELECT body FROM (SELECT body, kind FROM chat_message WHERE thread = ? ORDER BY threadSeq DESC LIMIT ?) WHERE kind = 'agent' AND body LIKE '%choices%' UNION ALL SELECT body FROM chat_message WHERE id = ? AND kind = 'agent'",
    thread.id,
    OFFERED_IN,
    thread.parentMessageId ?? "",
  ) as Array<{ body: string }>;
  return isOffered(body, rows.map((r) => r.body));
}

/**
 * Words the person said on Home: chat.to_assistant posts them for the person who called it, one step down. Straight from the person only (depth 1, so that call itself was at 0); an action that asks it on
 * is deeper. The module is checked as well as the name, because an installed app can choose a name and never a module (host/src/invoke.ts). Where the call began is judged by deliver, as for any post.
 */
const saidOnHome = (ctx: ChatCtx): boolean =>
  ctx.depth === 1 && ctx.callerModule === "chat" && ctx.callerCap === "chat.to_assistant";

/**
 * What a message sets in motion, once it is stored: message.received for the engine and the replicas, then the notices people get.
 * `author` is who the event names (the call's principal); a mention of a person who cannot see the thread notifies nobody (a private chat gains people only by threads.members.add, so a person it does not hold hears nothing).
 * `notify: false` sends message.received only. chat.start declares no message.direct, so the first message of a new direct message cannot notify the other person from there (a contract gap, see the packet comment).
 */
export function deliver(
  ctx: ChatCtx,
  thread: ThreadRec,
  m: MessageRec,
  mentions: Mention[],
  author: { kind: "person" | "agent" | "actor" | "service"; id: string },
  opts: {
    notify?: boolean;
    job?: boolean;
    /** For reading, not for answering, so no agent is woken: a copy of a thread message in the chat it hangs in, or a line that says where a thread went. */
    copy?: boolean;
    poke?: { agentId: string; by: string; outside?: boolean };
    /** The line tells an agent what its person answered on a card of theirs: the person's own act, so it counts as typed (see answeredCard). */
    answered?: boolean;
    /** No agent was in the chat when this was sent: one added later leaves it alone, however late the message is delivered. */
    nobodyHere?: boolean;
    /** An option an agent offered, or an answer after outside words: the agent's words, so never the person's own order. It still ends the orders before it. */
    pressed?: boolean;
    /** the pressed option stood in a chat that nothing from outside ever came into */
    ownAnswer?: boolean;
    /** The message a step of an automation posts, and the person whose own word that step is. */
    word?: ChatCtx["stepWord"];
    /** A line the system leaves in a person's name (a connect card's answer): never the person's typed words, whatever the call's origin. */
    quiet?: boolean;
    /** The person's own words from Home, put into the thread of their job by Vyre (own-thread.ts): typed there, so typed here. */
    fromHome?: { threadId: string; messageId: string };
  } = {},
): void {
  // a line Vyre writes itself wakes an agent only when it was made to: it names one, or it is a job's
  const forReading = opts.copy === true || isReviewLine(ctx, m) || (m.kind === "system" && mentions.length === 0 && opts.job !== true && opts.poke === undefined);
  const typed =
    author.kind === "person" &&
    (ctx.origin === "user" || ctx.origin === "sync") &&
    opts.poke === undefined &&
    opts.quiet !== true &&
    m.kind !== "system" &&
    m.kind !== "quiet" &&
    (ctx.depth === 0 || saidOnHome(ctx) || opts.answered === true);
  // typed on Home: if the agent has to act on it, the job gets a thread of its own
  const home = typed && opts.pressed !== true && saidOnHome(ctx) && markHomeOrder(ctx, thread, m, mentions);
  ctx.emit("message.received", thread.id, {
    messageId: m.id,
    threadId: thread.id,
    threadSeq: m.seq,
    author,
    kind: m.kind,
    depth: m.depth,
    mentions,
    hasBlocks: m.blocks.length > 0,
    ...(m.via ? { via: m.via.routineOwner } : {}),
    ...(m.filledBy !== undefined ? { filledBy: m.filledBy } : {}),
    ...(opts.job === true ? { job: true } : {}),
    ...(forReading ? { copy: true } : {}),
    ...(opts.nobodyHere === true ? { nobodyHere: true } : {}),
    // an agent speaks for the person it works for: the engine reads a private thread as that person when nobody has spoken in it yet
    // (and so does a line of the server's own that wakes an agent for someone, waiting-line.ts)
    ...((author.kind === "agent" || author.id === HOST_SERVICE) && ctx.actingFor?.startsWith("usr_")
      ? { actingFor: ctx.actingFor }
      : {}),
    // the turn an agent wrote this in: whose word it is, is the word of that turn (modules/engine/word.ts)
    ...(ctx.principal.kind === "agent" && ctx.thread !== undefined && ctx.turn?.row !== undefined
      ? { writtenIn: { threadId: ctx.thread, agentId: ctx.principal.id, row: ctx.turn.row } }
      : {}),
    ...(opts.word && author.kind === "person" && author.id === opts.word.person ? { word: opts.word } : {}),
    // a person typed this: not a line Vyre writes itself (system, quiet), whoever's press led to it, and not a line a module or the server posted in their name. Only these words can ask for an outward act (chat design, hole 3)
    ...(opts.fromHome || typed ? (opts.pressed === true ? { pressed: true } : { typed: true }) : {}),
    ...(typed && opts.ownAnswer === true ? { ownAnswer: true } : {}),
    // an answer on a card is theirs, but the agent wrote the question: it does not end what only their typed words end (a redo the reviewer started, the count of send backs)
    ...(typed && opts.answered === true ? { card: true } : {}),
    ...(home ? { home: true } : {}),
    // typed on Home, whatever the words: they answer nothing that was said in the chat, which Home does not show
    ...(typed && saidOnHome(ctx) ? { onHome: true } : {}),
    ...(typed && isMainChat(ctx.db, thread) ? { main: true } : {}),
    ...(opts.fromHome ? { jobOf: opts.fromHome } : {}),
    // a poke starts a turn for that agent now (threads.poke); its line is never the person's own typed request
    ...(opts.poke ? { poke: opts.poke } : {}),
  });
  if (opts.notify === false) return;
  const root = rootOf(ctx, thread);
  const direct = author.kind === "person" ? otherOfTwo(ctx, root, author.id) : undefined;
  if (direct !== undefined)
    ctx.emit("message.direct", thread.id, { messageId: m.id, threadId: thread.id, personId: direct, author });
  for (const mention of mentions) {
    // an @mention is the one new message that brings an archived chat back into that person's list (a direct message gets message.direct instead, but the mention still counts)
    if (mention.kind === "person" && mention.id !== author.id) unarchiveForMention(ctx, root.id, mention.id);
    if (mention.kind !== "person" || mention.id === author.id || mention.id === direct) continue;
    // never send anyone to a place they cannot open (owner's standing rule): a person who cannot read this chat (not in a private chat, not in an invite-only channel or a thread under it)
    // gets no notice and is not joined; the sender's own message keeps the mention, so their line offers Add, and the notice goes at Add
    if (!readableBy(ctx, thread, mention.id)) continue;
    // a person @mentioned in a thread is in it from now on: its replies reach them, and it is on their Threads page
    joinThread(ctx, thread, mention.id);
    ctx.emit("message.mentioned", thread.id, {
      messageId: m.id,
      threadId: thread.id,
      personId: mention.id,
      author,
      inThread: thread.kind === "thread",
    });
  }
  if (thread.kind === "thread") {
    // The people who follow an inline thread (follow.ts): those in it, whoever wrote the message above it and everyone who replied, less anyone who muted or left it.
    const follow = new Set(followersOf(ctx, thread));
    follow.delete(author.id);
    // someone this message @mentions hears the mention, not the reply as well
    for (const mention of mentions) if (mention.kind === "person") follow.delete(mention.id);
    for (const personId of follow) {
      ctx.emit("thread.replied", thread.id, {
        threadId: thread.id,
        ...(thread.parentThreadId !== undefined ? { parentThreadId: thread.parentThreadId } : {}),
        messageId: m.id,
        personId,
      });
    }
  }
}

/** Can this person read this thread: the read gate (canSpeak), asked as them. */
export function readableBy(ctx: ChatCtx, thread: ThreadRec, person: string): boolean {
  return canSpeak(asPerson(ctx, person), thread);
}

/** A crew teammate's thread: a helper thread whose line in the chat that started it says `crew`. People and the lead steer it directly; a plain helper thread takes no messages. */
function isCrewThread(ctx: ChatCtx, thread: ThreadRec): boolean {
  const line = thread.parentMessageId ? messageBy(ctx.db, thread.parentMessageId) : null;
  return (
    line?.blocks.some(
      (b) =>
        b["type"] === "helper" &&
        (b["data"] as Record<string, unknown> | undefined)?.["crew"] === true &&
        (b["data"] as Record<string, unknown>)["helperThreadId"] === thread.id,
    ) ?? false
  );
}

/**
 * A finished Job reports to the chat that started it with one message: a crew job with a `crew_result` block, a helper with a `helper` block that carries its ending status. That is work coming back, not agents
 * answering each other, so it does not count as a hop: a crew that runs while nobody is at the keyboard would otherwise stop after a few results. It also reaches the lead when the lead is the Job's own agent, which an
 * ordinary agent message never does. Only the real thing counts: the block names a Job's thread under this chat, and the poster is that Job's agent. Work one agent handed to another comes back the same way
 * (a `helper` block marked `handoff`, which names a thread under this chat rather than a helper's).
 */
function isJobResult(
  ctx: ChatCtx,
  thread: ThreadRec,
  authorId: string,
  blocks: Array<Record<string, unknown>>,
): boolean {
  for (const b of blocks) {
    const data = b["data"] as Record<string, unknown> | undefined;
    const crew = b["type"] === "crew_result";
    if (!crew && !(b["type"] === "helper" && (data?.["status"] === "done" || data?.["status"] === "failed"))) continue;
    const helperId = data?.["threadId"];
    const helper = typeof helperId === "string" ? threadBy(ctx.db, helperId) : null;
    if (
      helper &&
      helper.kind === (!crew && data?.["handoff"] === true ? "thread" : "helper") &&
      helper.parentThreadId === thread.id &&
      isCrewThread(ctx, helper) === crew &&
      agentsOf(ctx.db, helper.id).some((a) => a.agentId === authorId)
    )
      return true;
  }
  return false;
}

export async function post(ctx: ChatCtx, input: PostInput) {
  ensure(ctx.db);
  const thread = threadBy(ctx.db, input.threadId);
  if (!thread || !(canSpeak(ctx, thread) || carriesAnswer(ctx)))
    raise(ctx, "validation.not_found", "That chat does not exist or is not yours to write in.");
  const once = callKey<{ messageId: string }>(ctx, "chat.post", input);
  const answer = (made: { messageId: string }) => {
    const m = messageBy(ctx.db, made.messageId);
    if (!m) raise(ctx, "validation.not_found", "That message is gone.");
    return { message: messageOut(m, encOf(ctx.db, thread), askerOf(ctx)) };
  };
  const before = once.made();
  if (before) return answer(before);
  const author = ctx.principal;
  if (
    thread.kind === "helper" &&
    !isCrewThread(ctx, thread) &&
    !(author.kind === "agent" && agentsOf(ctx.db, thread.id).some((a) => a.agentId === author.id)) &&
    !(author.kind === "agent" && isJobResult(ctx, thread, author.id, (input.blocks ?? []) as Array<Record<string, unknown>>))
  ) {
    raise(
      ctx,
      "validation.bad_input",
      "A helper chat takes no messages. Steer the helper from the chat that started it.",
    );
  }
  // a company Automation holds on to what it was given on the channel, so the channel says itself that it is not in use.
  // Only its own chat and the replies in it: a chat that carries on from a message, and a task's chat, name that message too and are no part of the channel (threadHome in host/src/gateway/resources.ts)
  let at: ThreadRec | null = isTenantService(author) ? thread : null;
  while (at?.kind === "thread" && at.scopeType === undefined) at = at.parentThreadId === undefined ? null : threadBy(ctx.db, at.parentThreadId);
  if (at?.channelId !== undefined && channelBy(ctx.db, at.channelId)?.archived)
    raise(ctx, "validation.bad_input", "This channel is archived. Bring it back first.", { reason: "archived" });
  if (thread.closedAt !== undefined) {
    // a thread of a project, and a person's main chat with an agent, open again when anyone writes in them; any other chat still asks to be reopened first
    if (thread.projectId === undefined && !isMainChat(ctx.db, thread))
      raise(ctx, "validation.bad_input", "This chat is closed. Reopen it to write in it.");
    reopenThread(ctx, thread, "write");
  }

  const blocks = await sealCards(ctx, cleanBlocks(ctx, input.blocks));
  const attachments = [...new Set(input.attachments ?? [])];
  // someone with no standing in the Space (a guest) sends plain words: no cards (a forged system card would read as the server's own) and no files they have no way to name
  const outsider = author.kind === "person" && !seesSpace(ctx);
  if (outsider && (blocks.length > 0 || attachments.length > 0))
    raise(ctx, "validation.bad_input", "Guests send plain text in a channel.");
  if (input.body.trim() === "" && blocks.length === 0 && attachments.length === 0)
    raise(ctx, "validation.bad_input", "Write something, or attach a file.");
  if (input.body.length > MAX_BODY) raise(ctx, "validation.bad_input", `A message can hold at most ${MAX_BODY} characters.`);
  const body = await withoutKeys(ctx, input.body);
  const mentions = await namedInReach(
    ctx,
    cleanMentions(ctx, input.mentions),
    // a guest holds no view on any agent: what they name outside the chat stays a plain mention (no turn), as it always was
    (agentId) => mayAskInChat(ctx, agentId, thread.id) || !seesSpace(ctx),
  );
  if (input.via !== undefined && author.kind !== "agent")
    raise(ctx, "validation.bad_input", "Only an agent posts on a routine.");

  // A resent message (the offline queue replays) carries the id the device gave it: the same id in the same thread is the same message.
  if (input.clientId !== undefined) {
    const prior = messageBy(ctx.db, input.clientId);
    if (prior) {
      if (prior.thread !== thread.id) raise(ctx, "validation.bad_input", "That message id belongs to another chat.");
      return { message: messageOut(prior, encOf(ctx.db, thread), askerOf(ctx)) };
    }
  }
  let replyTo: MessageRec | null = null;
  if (input.replyTo !== undefined) {
    replyTo = messageAsMe(ctx, input.replyTo);
    if (!replyTo || replyTo.thread !== thread.id)
      raise(ctx, "validation.bad_input", "The message you reply to is not in this chat.");
  }

  // the engine's key for an agent's answer ends in the turn that wrote it (host/src/seams/engine.ts)
  const turn = author.kind === "agent" ? /^brg-.+-(trn_[A-Za-z0-9_]+)$/.exec(input.idempotencyKey ?? "")?.[1] : undefined;

  // Hops: an agent answering another agent is one hop further from the last person who spoke; a person's message starts again at 0. A Job's line (a helper's or a teammate's
  // result) is posted whatever the budget says, so the work lands, but it carries the next hop: the lead's answer to it parks at the limit (owner ruling, 3 Nov 2026).
  // A line an automation posts counts too when an agent was behind its Run: the person is its author, and they did not write it. It never goes past the limit, and in a chat
  // with no agent there is nothing to count.
  let depth = 0;
  // the line that uses up the last hop: nothing more runs until a person writes, and it says so itself
  let last: number | undefined;
  const job = author.kind === "agent" && isJobResult(ctx, thread, author.id, blocks);
  const agentLine = author.kind === "person" ? readAgentLine(input.idempotencyKey) : null;
  const anAgentHears = mentions.some((m) => m.kind === "agent") || agentsOf(ctx.db, thread.id).length > 0 || agentsOf(ctx.db, rootOf(ctx, thread).id).length > 0;
  if (job) {
    depth = (lastCounted(ctx.db, thread.id)?.depth ?? 0) + 1;
  } else if (agentLine && anAgentHears) {
    const limit = await hopLimit(ctx);
    depth = Math.min(roundOf(ctx.db, agentLine.from ?? thread.id) + 1, limit);
    if ((lastCounted(ctx.db, thread.id)?.depth ?? 0) < limit && depth >= limit) last = limit;
  } else if (author.kind === "agent") {
    const stands = lastCounted(ctx.db, thread.id);
    // The further messages of one turn are the same answer. The same agent in a new turn is a new one, but only once agents have gone back and forth (two whose answers cross each posted twice
    // in a row, past the limit). An agent carrying on alone, or on a routine, is not counted for coming back, and that rule never refuses an answer by itself: it stops at the limit.
    const max = await hopLimit(ctx);
    const after = (m: MessageRec | null): number => {
      if (!m || !(refOf(m.author).kind === "agent" || m.depth > 0)) return 0;
      const again = input.via === undefined && m.turn !== undefined && turn !== undefined && m.turn !== turn && backAndForth(ctx.db, thread.id) && m.depth < max;
      return m.author === author.id && !again ? m.depth : m.depth + 1;
    };
    // A reply never counts lower than where the chat stands: answering a person's old message would otherwise start the count again.
    const prev = replyTo && after(replyTo) > after(stands) ? replyTo : stands;
    depth = after(prev);
    if (depth >= 1) {
      const limit = max;
      // a job's line never costs an agent its answer: the answer lands, at the limit, and starts nobody
      if (prev && refOf(prev.author).kind !== "agent") depth = Math.min(depth, limit);
      if (depth === limit && prev && depth > prev.depth) last = limit;
      if (depth > limit)
        raise(
          ctx,
          "permission.limit",
          `The agents have handed this back and forth ${limit} times. A person has to reply before they go on.`,
          { limit, depth },
        );
    }
  }

  // "@Billing, sum this up" in a chat of their own: a person who @mentions an agent that is not in the chat brings it in as a listener (it answers when mentioned, and the person who mentioned it pays for
  // the turn it causes). Only for a person's own chat and only for an agent they may see (refused above); a channel's agents are its managers' to add. A thread hangs off a message or a task, and anyone in it,
  // person or agent, may bring an agent into that one thread, wherever the thread hangs.
  // A guest changes nobody's roster: a mention of an agent that is not here stays a plain mention for them.
  if (
    !outsider &&
    ((author.kind === "person" && thread.kind === "chat" && thread.channelId === undefined) ||
      ((author.kind === "person" || author.kind === "agent") && thread.kind === "thread"))
  ) {
    const here = new Set(agentsOf(ctx.db, thread.id).map((a) => a.agentId));
    for (const mention of mentions) {
      if (mention.kind !== "agent" || here.has(mention.id)) continue;
      const back = addAgent(ctx, thread.id, { agentId: mention.id, mode: "listen", addedBy: author.id });
      ctx.emit("agent.engaged", thread.id, { threadId: thread.id, agentId: mention.id, mode: "listen", by: author.id });
      if (back) await broughtBack(ctx, thread, mention.id);
      here.add(mention.id);
    }
  }

  // an answer to an agent's message is for that agent
  if (!outsider) {
    const spokenTo = await mentionOfAnswered(ctx, thread, { text: body, mentions, replyTo });
    if (spokenTo) mentions.push(spokenTo);
  }

  // an agent filled this in through an automation: the message says so, because its author line names somebody else
  const words = ctx.byAgent ?? ctx.typedBy;
  const filled = author.kind !== "agent" && words !== undefined ? { filledBy: words } : {};
  const fromTerminal = ctx.origin === "terminal" ? { terminal: true } : {};

  // a project chat nobody leads: the message goes to the writer's own Assistant instead of nowhere. What an agent put into an automation asks nobody.
  if (!outsider && !("filledBy" in filled)) {
    const replyToPerson = replyTo && refOf(replyTo.author).kind === "person" ? replyTo.author : undefined;
    const stand = await writersAssistantWhenNobodyLeads(ctx, thread, { text: body, mentions, replyToPerson });
    if (stand) mentions.push(stand);
  }

  // "@Reviewer": only words a person typed themselves call it, and a guest calls nothing
  const typed =
    !outsider && author.kind === "person" && !("filledBy" in filled) && input.via === undefined && (ctx.depth ?? 0) === 0 && (ctx.origin === "user" || ctx.origin === "sync");
  const review = typed && (await reviewerCalled(ctx, thread, body));

  const answered = answeredCard(ctx, thread, author, input.idempotencyKey);
  const option = author.kind === "person" && pressedOption(ctx, thread, body, input.idempotencyKey);
  const agentsWords = option || (author.kind === "person" && (await answersOutsideWords(ctx, thread, body, answered)));
  // nothing from outside can have put the option there: then pressing it is as good as typing it (engine beganBy)
  const ownAnswer = option && !(await outsideIn(ctx, thread));

  const posted = together(ctx, () => {
    const already = once.made();
    if (already) return { made: already, again: true };
    const m = insertMessage(ctx, thread.id, {
      ...(input.clientId !== undefined ? { id: input.clientId } : {}),
      author: author.id,
      kind: author.kind === "agent" ? "agent" : "text",
      body,
      blocks: last === undefined ? blocks : [...blocks, { type: "turn_status", v: 1, id: mintId("blk", ctx.now()), data: { state: "note", text: `The agents stopped after ${last} answers in a row. They go on when you write.` } }],
      ...(input.replyTo !== undefined ? { replyTo: input.replyTo } : {}),
      ...(input.via ? { via: { routineOwner: input.via.routineOwner } } : {}),
      ...(turn !== undefined ? { turn } : {}),
      ...(author.kind === "agent" && ctx.actingFor !== undefined && !ctx.sharedKey ? { paidBy: ctx.actingFor } : {}),
      // whose turn it was, whoever paid: the saved steps of the reply are theirs to read whole (F51)
      ...(author.kind === "agent" && ctx.actingFor?.startsWith("usr_") ? { askedBy: ctx.actingFor } : {}),
      ...filled,
      ...fromTerminal,
      depth,
      attachments,
    });
    recordMentions(ctx, m.id, thread.id, mentions);
    // a person who replies in a thread is in it: its later replies reach them and it counts on their Threads row
    if (author.kind === "person") joinThread(ctx, thread, author.id);
    saveScreen(ctx, thread.id, m.id, input.screen);
    deliver(
      ctx,
      thread,
      m,
      mentions,
      { kind: author.kind, id: author.id },
      {
        job,
        copy: review && !mentions.some((m) => m.kind === "agent"),
        answered,
        pressed: agentsWords,
        ownAnswer,
        ...(ctx.stepWord ? { word: ctx.stepWord } : {}),
        nobodyHere: agentsOf(ctx.db, thread.id).length === 0 && agentsOf(ctx.db, rootOf(ctx, thread).id).length === 0,
      },
    );
    const ended = author.kind === "agent" ? homeResult(ctx, thread, m, maySayItsName) : undefined;
    if (ended) referenceLine(ctx, ended.main, ended.words, { thread, lead: ended.lead });
    // "Also post to the chat" from a thread: the same words in the chat the thread hangs in, marked as coming from the thread, so the main chat reads the outcome and not the work. It is a copy, not a message to answer.
    const root =
      input.alsoToChat === true && thread.kind === "thread" && thread.parentThreadId !== undefined
        ? threadBy(ctx.db, thread.parentThreadId)
        : null;
    if (root && canSpeak(ctx, root) && root.kind !== "helper") {
      const copy = insertMessage(ctx, root.id, {
        author: author.id,
        kind: author.kind === "agent" ? "agent" : "text",
        body,
        blocks: [
          {
            type: "from_thread",
            v: 1,
            id: mintId("blk", ctx.now()),
            data: { threadId: thread.id, messageId: m.id },
            state: "done",
            traceId: ctx.trace.traceId,
          },
        ],
        ...filled,
        ...fromTerminal,
        // the copy of an agent's answer counts as that answer: at 0 it would start the count of answers in a row again
        depth,
      });
      deliver(ctx, root, copy, [], { kind: author.kind, id: author.id }, { notify: false, copy: true });
    }
    once.keep({ messageId: m.id });
    return { made: { messageId: m.id }, again: false };
  });
  if (posted.again) return answer(posted.made);
  if (review) {
    const on = await reviewerModel(ctx, thread.id, body);
    const note = (words: string): unknown => insertMessage(ctx, thread.id, { author: author.id, kind: "system", body: words, depth: 0 });
    if (on.kind === "refused") note(on.said);
    else await startReviewer(ctx, thread, author.id, note, on.kind === "use" ? { on } : {});
  }
  if (typed && thread.kind !== "helper" && (AUTO_ON.test(body) || AUTO_OFF.test(body))) await switchReviewer(ctx, thread, author.id, AUTO_ON.test(body));
  // a person's own typed "send it" presses the "Send this to <name>?" card it answers (lane l-agentdm)
  if (
    author.kind === "person" &&
    ctx.depth === 0 &&
    (ctx.origin === "user" || ctx.origin === "sync") &&
    body.trim() !== ""
  )
    await approveInChat(ctx, thread.id, body, {
      seq: messageBy(ctx.db, posted.made.messageId)?.seq,
      more: attachments.length > 0 || input.replyTo !== undefined,
    });
  return answer(posted.made);
}
