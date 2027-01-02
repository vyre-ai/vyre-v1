// Threads, channels and waiting blocks (spec 2.5, 3.2, 4.6; ARCH 6.1, 7.2).
//   chat.start                   a chat, an Ask pane, a direct message, or (scopeType 'run') the one thread of a Run, shown as a line in the subject record's channel,
//                                or (scopeType 'task') the one thread of a task: unlisted, open like a Run's, its agents listen and run only when woken or mentioned
//   chat.thread                  the inline thread under a message
//   threads.make_channel         a private chat becomes a channel with another person; the chat stays private
//   channels.create              a named room, public to the Team Space or invite-only; a record's channel is a Project or Journey channel
//   chat.answer_block / chat.approve_plan   answers to the blocks that park a turn; the engine reads block.answered and queues the wake
import { folderAsk, keepTrust, mustBeAsked } from "./folder-trust.ts";
import { carryFolderBy, keepFolderBy } from "./folder-by.ts";
import { plainSeat } from "./plain-seat.ts";
import { countOpened } from "./agent-opens.ts";
import {
  MAX_NAME,
  addAgent,
  agentsReplyInThreads,
  addMember,
  agentsOf,
  askerOf,
  blockBy,
  channelBy,
  channelByName,
  channelOfRecord,
  channelOut,
  ensure,
  insertChannel,
  insertMessage,
  insertThread,
  membersOf,
  messageBy,
  mintId,
  patchBlockInMessage,
  planBy,
  raise,
  refuseUnseenAgents,
  threadBy,
  threadOut,
  together,
} from "../projections.ts";
import { asksNothing } from "../../../lib/old-chat.ts";
import { messageAsMe } from "./floor.ts";
import { callKey } from "../call-key.ts";
import type { ChatCtx, Mode, PlanStep, ThreadRec } from "../projections.ts";
import { deliver } from "./post.ts";
import { answersForTask, canSpeak, isDirect, seesOwner } from "./may-read.ts";
import { privateFork } from "./g27.ts";
import { ALREADY_DECIDED, tellAgent } from "./waiting.ts";
import { signinPeople } from "./g24d.ts";
import { mustSeePlace, projectFor } from "./link.ts";
import { leaveChannelLine, leaveContinued, sourceMessage } from "./continue.ts";
import { continueSeated, replyThread } from "./continue-seated.ts";
import { notHere, refuseGone } from "./still-here.ts";
import { lineWithoutKeys, openingWithoutKeys } from "./pasted.ts";
import { allWithoutKeys, valueWithoutKeys } from "../../../host/src/ctx/pasted-vault.ts";

type Row = Record<string, unknown>;
const MAX_AGENTS = 20;

function uniqueIds(ctx: ChatCtx, ids: string[] | undefined, prefix: string, what: string): string[] {
  const out: string[] = [];
  for (const id of ids ?? []) {
    if (!id.startsWith(prefix)) raise(ctx, "validation.bad_input", `That is not ${what}.`, { id });
    if (!out.includes(id)) out.push(id);
  }
  if (out.length > MAX_AGENTS && prefix === "agt_")
    raise(ctx, "validation.bad_input", `A chat can have at most ${MAX_AGENTS} agents.`);
  return out;
}

/** Channel names are plain words people type after a #: trimmed, spaces collapsed, no leading #. */
function cleanName(ctx: ChatCtx, raw: string): string {
  const name = raw.trim().replace(/^#+/, "").trim().replace(/\s+/g, " ");
  if (name === "") raise(ctx, "validation.bad_input", "Give the channel a name.");
  if (name.length > MAX_NAME)
    raise(ctx, "validation.bad_input", `A channel name can be at most ${MAX_NAME} characters.`);
  return name;
}

function emitAgentsEngaged(
  ctx: ChatCtx,
  threadId: string,
  agents: Array<{ agentId: string; mode: Mode }>,
  by: string,
): void {
  for (const a of agents) ctx.emit("agent.engaged", threadId, { threadId, agentId: a.agentId, mode: a.mode, by });
}

export function emitStarted(ctx: ChatCtx, t: ThreadRec): void {
  ctx.emit("thread.started", t.id, {
    threadId: t.id,
    kind: t.kind,
    starter: t.starter ?? ctx.principal.id,
    ...(t.parentThreadId !== undefined ? { parentThreadId: t.parentThreadId } : {}),
    ...(t.channelId !== undefined ? { channelId: t.channelId } : {}),
    ...(t.scopeType !== undefined ? { scopeType: t.scopeType } : {}),
    ...(t.scopeId !== undefined ? { scopeId: t.scopeId } : {}),
    ...(t.projectId !== undefined ? { projectId: t.projectId } : {}),
    ...(t.projectId !== undefined ? { reach: t.reach } : {}),
  });
}

/** A direct message between the same two people is one conversation: starting it again opens it. */
/** The direct message of two people: no agent in it (the query skips agent chats, so twenty group chats with the same person cannot hide it), then isDirect for the exact rule. */
function directBetween(ctx: ChatCtx, a: string, b: string): ThreadRec | null {
  const rows = ctx.db.all(
    `SELECT t.id AS id FROM chat_thread t
      WHERE t.kind = 'chat' AND t.channelId IS NULL AND t.scopeType IS NULL AND t.deleted_at IS NULL
        AND EXISTS (SELECT 1 FROM chat_thread_member m WHERE m.thread = t.id AND m.principal = ? AND m.deleted_at IS NULL)
        AND EXISTS (SELECT 1 FROM chat_thread_member m WHERE m.thread = t.id AND m.principal = ? AND m.deleted_at IS NULL) AND NOT EXISTS (SELECT 1 FROM chat_thread_agent x WHERE x.thread = t.id AND x.deleted_at IS NULL)
      ORDER BY t.createdAt LIMIT 20`,
    a,
    b,
  ) as Row[];
  for (const r of rows) {
    const t = threadBy(ctx.db, String(r["id"]));
    if (t && isDirect(ctx, t)) return t;
  }
  return null;
}

export interface StartInput {
  kind: "chat" | "ask";
  agentIds: string[];
  personId?: string;
  title?: string;
  scopeType?: string;
  scopeId?: string;
  folderId?: string;
  recordId?: string;
  model?: string;
  provider?: string;
  effort?: string;
  first?: string;
  idempotencyKey?: string;
  /** The project the thread belongs to. Left out: a thread on its own. */
  projectId?: string;
  /** The piece of the project's Plan (a task id) this thread is about: the one thread of that task. */
  pieceId?: string;
  /** Who can read it: the whole project, or only the people named. */
  reach?: "project" | "people";
  people?: string[];
  /** A message this thread carries on from. The source gets one quiet line; nothing is copied. */
  from?: { threadId: string; messageId: string };
}

/** The first message of a new thread, from the caller. */
function postFirst(ctx: ChatCtx, t: ThreadRec, body: string | undefined): void {
  if (body === undefined || body.trim() === "") return;
  together(ctx, () => {
    const m = insertMessage(ctx, t.id, {
      author: ctx.principal.id,
      kind: ctx.principal.kind === "agent" ? "agent" : "text",
      body,
    });
    const copy = t.scopeType === "imported_session" && asksNothing(body); // the agent reads it with the first question
    deliver(ctx, t, m, [], { kind: ctx.principal.kind, id: ctx.principal.id }, { notify: false, copy });
  });
}

/** The answer to a start that was already done. Asked again later: the caller may have left the chat since. */
function startedBefore(ctx: ChatCtx, threadId: string) {
  const t = threadBy(ctx.db, threadId);
  if (!t || !canSpeak(ctx, t)) raise(ctx, "validation.not_found", "That chat is gone.");
  return { thread: threadOut(ctx.db, t) };
}

/** The people a thread starts with. Any number, all of them from the project: a list that cannot be checked is refused, and nobody is added past the project. */
function peopleToSeat(ctx: ChatCtx, named: string[] | undefined, onProject: string[] | undefined): string[] {
  const people = uniqueIds(ctx, named, "usr_", "a person");
  if (onProject === undefined || people.length === 0) return people;
  if (onProject.length === 0)
    raise(ctx, "internal.unavailable", "Who is on the project cannot be checked just now. Try again in a moment.");
  const outside = people.filter((p) => !onProject.includes(p));
  if (outside.length > 0)
    raise(ctx, "validation.bad_input", "Only people on the project can be in a thread of it.", { people: outside });
  return people;
}

/**
 * threads.start as the product calls it. A thread for chosen people is made first and the people are added to it after: each is let in at the door by name, and the door knows a thread only once the call that made it is done.
 * Everybody is checked before anything is made, and the opening message comes last, so the people it is for can read it.
 */
export async function startSeated(ctx: ChatCtx, input: StartInput) {
  if (!ctx.call || input.reach !== "people" || input.projectId === undefined || (input.people ?? []).length === 0)
    return start(ctx, input, "threads.start");
  ensure(ctx.db);
  mustSeePlace(ctx, { folderId: input.folderId });
  const once = callKey<{ threadId: string }>(ctx, "threads.start", input);
  const before = once.made();
  if (before) return startedBefore(ctx, before.threadId);
  const people = peopleToSeat(ctx, input.people, (await projectFor(ctx, input.projectId)).people);
  refuseGone(ctx, await notHere(ctx, people));
  const { people: _people, first, idempotencyKey, ...rest } = await openingWithoutKeys(ctx, input);
  const made = (await ctx.call("threads.start", {
    ...rest,
    ...(idempotencyKey === undefined ? {} : { idempotencyKey: `${idempotencyKey}:thread` }),
  })) as Awaited<ReturnType<typeof start>>;
  const id = String(made.thread.threadId);
  const asker = askerOf(ctx);
  // asked again after a stop half way: the same thread comes back, and only who is missing is let in
  const inside = membersOf(ctx.db, id);
  for (const personId of people)
    if (personId !== asker && !inside.includes(personId))
      await ctx.call("threads.members.add", { threadId: id, personId });
  const t = threadBy(ctx.db, id)!;
  together(ctx, () => {
    if (once.made()) return;
    postFirst(ctx, t, first);
    once.keep({ threadId: id });
  });
  return { thread: threadOut(ctx.db, t) };
}

export async function start(ctx: ChatCtx, raw: StartInput, cap: "chat.start" | "threads.start" = "chat.start") {
  ensure(ctx.db);
  const once = callKey<{ threadId: string }>(ctx, cap, raw);
  const answer = (made: { threadId: string }) => startedBefore(ctx, made.threadId);
  const before = once.made();
  if (before) return answer(before);
  mustSeePlace(ctx, { folderId: raw.folderId }, true);
  const asker = askerOf(ctx);
  // A piece is a task: its thread is the task chat, so it is the same thread the scope fields name.
  if (raw.pieceId !== undefined && (raw.scopeType !== undefined || raw.scopeId !== undefined))
    raise(ctx, "validation.bad_input", "Name the piece with pieceId, or the object with scopeType and scopeId, not both.");
  const input: StartInput = await openingWithoutKeys(ctx,
    raw.pieceId === undefined ? raw : { ...raw, scopeType: "task", scopeId: raw.pieceId });
  const reach = input.reach ?? "project";
  if (input.projectId === undefined && (input.reach === "people" || (input.people ?? []).length > 0))
    raise(ctx, "validation.bad_input", "Name people only for a thread of a project.");
  const project = input.projectId === undefined ? undefined : await projectFor(ctx, input.projectId);
  const people = peopleToSeat(ctx, input.people, project?.people);
  const source = input.from === undefined ? undefined : sourceMessage(ctx, input.from.threadId, input.from.messageId);
  const picked = uniqueIds(ctx, input.agentIds, "agt_", "an agent");
  const plain = await plainSeat(ctx, { ...input, agentIds: picked }, asker);
  const agentIds = plain === undefined ? picked : [plain];
  await refuseUnseenAgents(ctx, agentIds);
  const personId = input.personId;
  if (personId !== undefined) {
    if (!personId.startsWith("usr_")) raise(ctx, "validation.bad_input", "That is not a person.", { id: personId });
    if (personId === asker) raise(ctx, "validation.bad_input", "You cannot start a chat with yourself.");
  }
  // asked here, before the chats that exist are looked up: from there to the new chat nothing waits, so two calls at once never make two
  const gone = await notHere(ctx, [...(personId === undefined ? [] : [personId]), ...people].filter((p) => p !== asker));
  if ((input.scopeType === undefined) !== (input.scopeId === undefined))
    raise(ctx, "validation.bad_input", "Name the object with both scopeType and scopeId.");
  const isRun = input.scopeType === "run";
  const isTask = input.scopeType === "task";

  if (input.kind === "ask") {
    if (isRun) raise(ctx, "validation.bad_input", "A Run has a chat, not an Ask pane.");
    if (isTask) raise(ctx, "validation.bad_input", "A task has a chat, not an Ask pane.");
    if (input.scopeType === undefined)
      raise(ctx, "validation.bad_input", "An Ask pane is about something: say which record, file, event or page.");
    if (personId !== undefined)
      raise(ctx, "validation.bad_input", "An Ask pane is private. Start a chat to talk to a person.");
    if (agentIds.length === 0) raise(ctx, "validation.bad_input", "Pick the agent to ask.");
  } else if (agentIds.length === 0 && personId === undefined && !isTask && project === undefined) {
    // a thread of a project may start with nobody in it: its first message is answered as in the main chat (no-lead.ts)
    raise(ctx, "validation.bad_input", "Pick an agent or a person to talk to.");
  }
  if (isRun) {
    if (!input.scopeId!.startsWith("run_"))
      raise(ctx, "validation.bad_input", "A Run chat is named by its Run id.", { scopeId: input.scopeId });
    if (personId !== undefined)
      raise(ctx, "validation.bad_input", "A Run chat belongs to the Run, not to a pair of people.");
  }
  if (isTask) {
    if (!input.scopeId!.startsWith("tsk_"))
      raise(ctx, "validation.bad_input", "A task chat is named by its task id.", { scopeId: input.scopeId });
    if (personId !== undefined)
      raise(ctx, "validation.bad_input", "A task chat belongs to the task, not to a pair of people.");
  }

  // One chat per Run: starting it again opens the one that exists.
  if (isRun) {
    const row = (
      ctx.db.all(
        "SELECT id FROM chat_thread WHERE kind = 'run' AND scopeId = ? AND deleted_at IS NULL",
        input.scopeId,
      ) as Row[]
    )[0];
    if (row) {
      const t = threadBy(ctx.db, String(row["id"]))!;
      if (!canSpeak(ctx, t)) raise(ctx, "validation.not_found", "That chat does not exist or is not yours.");
      return { thread: threadOut(ctx.db, t) };
    }
  }
  // One thread per task, whoever asks: the agents of a task listen in it and run only when woken or mentioned.
  if (isTask) {
    const row = (
      ctx.db.all(
        "SELECT id FROM chat_thread WHERE kind = 'thread' AND scopeType = 'task' AND scopeId = ? AND deleted_at IS NULL",
        input.scopeId,
      ) as Row[]
    )[0];
    if (row) {
      const t = threadBy(ctx.db, String(row["id"]))!;
      if (!canSpeak(ctx, t)) raise(ctx, "validation.not_found", "That chat does not exist or is not yours.");
      return { thread: threadOut(ctx.db, t) };
    }
  }
  // no chat yet: one is started only about a run or a task the caller may see
  if ((isRun || isTask) && !seesOwner(ctx, isRun ? "run" : "task", input.scopeId!))
    raise(ctx, "validation.not_found", "That chat does not exist or is not yours.");
  // One Ask per person, agent and object: opening it again from any door finds the same conversation. An opening message starts a session of its own, and a comment's pane is its own conversation (it names its record).
  if (input.kind === "ask" && input.first === undefined && input.recordId === undefined) {
    const row = (
      ctx.db.all(
        "SELECT t.id AS id FROM chat_thread t JOIN chat_thread_agent a ON a.thread = t.id AND a.deleted_at IS NULL WHERE t.kind = 'ask' AND t.scopeType = ? AND t.scopeId = ? AND t.starter = ? AND a.agentId = ? AND t.closedAt IS NULL AND t.deleted_at IS NULL AND t.recordId IS NULL ORDER BY t.createdAt DESC LIMIT 1",
        input.scopeType,
        input.scopeId,
        asker,
        agentIds[0],
      ) as Row[]
    )[0];
    if (row) return { thread: threadOut(ctx.db, threadBy(ctx.db, String(row["id"]))!) };
  }
  // The same two people have one direct message.
  if (personId !== undefined && agentIds.length === 0 && input.scopeType === undefined) {
    const dm = directBetween(ctx, asker, personId);
    if (dm) {
      together(ctx, () => {
        if (once.made()) return;
        postFirst(ctx, dm, input.first);
        once.keep({ threadId: dm.id });
      });
      return answer({ threadId: dm.id });
    }
  }

  // a chat that exists still opens, so what was said can be read; a new one is not made
  refuseGone(ctx, gone);

  const agentsForum = input.scopeType === "forum" && personId === undefined && people.every((p) => p === asker);

  // A Run in a record's channel shows up there as one line, and its chat hangs under that line.
  const channel = isRun && input.recordId !== undefined ? channelOfRecord(ctx.db, input.recordId) : null;
  const main = channel ? threadBy(ctx.db, channel.mainThread) : null;
  const made = together(ctx, () => {
    const already = once.made();
    if (already) return { before: already.threadId };
    // The chat every task gets is not one an agent chose to open: Tasks or the engine makes it, one per task, and a task must never be left without its place
    const forTask = input.scopeType === "task" && (ctx.callerModule === "tasks" || ctx.callerModule === "engine");
    const opened = forTask ? () => {} : countOpened(ctx, asker, "validation.bad_input");
    let parent = source === undefined ? undefined : { threadId: source.thread.id, messageId: source.message.id };
    if (main) {
      const line = insertMessage(ctx, main.id, {
        author: ctx.principal.id,
        kind: "system",
        body: `${input.title?.trim() || "A Run"} started. Its chat is in this thread.`,
      });
      deliver(ctx, main, line, [], { kind: ctx.principal.kind, id: ctx.principal.id }, { notify: false });
      parent = { threadId: main.id, messageId: line.id };
    }
    const t = insertThread(ctx, {
      kind: isRun ? "run" : isTask ? "thread" : input.kind,
      title: input.title?.trim() || undefined,
      starter: asker,
      // the project's record stays beside projectId for the screens of 1.0 that read the chats about a record
      recordId: input.recordId ?? (input.kind === "chat" ? project?.recordId : undefined),
      folderId: input.folderId,
      scopeType: input.scopeType,
      scopeId: input.scopeId,
      parentThreadId: parent?.threadId,
      parentMessageId: parent?.messageId,
      // a chat about the Forum is where an agent reads and answers it by itself (engine/quiet-join.ts): it is nobody's to read, so no list shows it.
      // With another person in it, it is theirs to read and is listed like any chat.
      listed: input.kind === "chat" && !isRun && !isTask && !agentsForum,
      projectId: project?.projectId,
      reach: project === undefined ? undefined : reach,
      // an agent that starts a chat from its own chat is no freer in the new one
      levelFrom: ctx.principal.kind === "agent" ? ctx.thread : undefined,
    });
    opened(t.id);
    keepFolderBy(ctx, t.id, input.folderId);
    if (asker.startsWith("usr_")) addMember(ctx, t.id, asker, "owner");
    if (personId !== undefined) addMember(ctx, t.id, personId);
    for (const p of people) addMember(ctx, t.id, p);
    if (source !== undefined) leaveContinued(ctx, source.thread, t);
    // The first agent leads when nobody else is talking; a second person (a direct message) or more agents mean the rest listen.
    const engaged = agentIds.map((agentId, i): { agentId: string; mode: Mode } => ({
      agentId,
      mode: i === 0 && personId === undefined && !isTask ? "lead" : "listen",
    }));
    for (const a of engaged)
      addAgent(ctx, t.id, { ...a, model: input.model, provider: input.provider, effort: input.effort, addedBy: asker, plain: plain !== undefined });

    emitStarted(ctx, t);
    emitAgentsEngaged(ctx, t.id, engaged, asker);
    postFirst(ctx, t, input.first);
    once.keep({ threadId: t.id });
    return { fresh: t };
  });
  // a chat made in this very call is handed over as it is: the door does not know the task it is about yet, when that is being made too
  return "fresh" in made ? { thread: threadOut(ctx.db, made.fresh) } : answer({ threadId: made.before });
}

// ---- inline threads ---------------------------------------------------------------------------------------------------------------------------------

export async function thread(ctx: ChatCtx, input: { threadId: string; messageId: string }) {
  ensure(ctx.db);
  const parent = threadBy(ctx.db, input.threadId);
  const msg = messageAsMe(ctx, input.messageId);
  if (!parent || !msg || msg.thread !== parent.id || !canSpeak(ctx, parent))
    raise(ctx, "validation.not_found", "That message does not exist or is not yours to reply to.");
  const existing = replyThread(ctx, msg.id);
  if (existing) return { thread: threadOut(ctx.db, existing) };
  // a thread of a project has no reply threads in 2.0: the talk carries on in a thread of the project, and the parent keeps a line that says so
  if (parent.projectId !== undefined) return continueSeated(ctx, { threadId: parent.id, messageId: msg.id }, { reply: true });

  const asker = askerOf(ctx);
  const t = together(ctx, () => {
    const t = insertThread(ctx, {
      kind: "thread",
      starter: asker,
      parentThreadId: parent.id,
      parentMessageId: msg.id,
      listed: false,
    });
    if (asker.startsWith("usr_")) addMember(ctx, t.id, asker, "owner");
    // whoever wrote the message is in its thread: replies to what they said reach them
    if (msg.author.startsWith("usr_") && msg.author !== asker) addMember(ctx, t.id, msg.author);
    // An agent works inside the thread under its own message, and the agent that opens a thread leads it (spec 2.5); people's threads otherwise leave agents listening.
    const leads = [msg.author, ctx.principal.id].filter((id, i, all) => id.startsWith("agt_") && all.indexOf(id) === i);
    if (leads.length > 0) addAgent(ctx, t.id, { agentId: leads[0]!, mode: "lead", addedBy: asker });
    // Where agents reply in threads, the agents of the chat are in its threads as they are in the chat: the thread is where they answer, so a question asked inside it is answered there.
    if (agentsReplyInThreads(parent)) {
      for (const a of agentsOf(ctx.db, parent.id)) {
        addAgent(ctx, t.id, {
          agentId: a.agentId,
          mode: a.mode === "lead" && leads.length > 0 ? "listen" : a.mode,
          ...(a.model !== undefined ? { model: a.model } : {}),
          ...(a.provider !== undefined ? { provider: a.provider } : {}),
          ...(a.plain === true ? { plain: true } : {}),
          ...(a.effort !== undefined ? { effort: a.effort } : {}),
          ...(a.accountRef !== undefined ? { accountRef: a.accountRef } : {}),
          ...(a.quiet === true ? { quiet: true } : {}),
          addedBy: asker,
        });
      }
    }
    emitStarted(ctx, t);
    return t;
  });
  return { thread: threadOut(ctx.db, t) };
}

// ---- channels ---------------------------------------------------------------------------------------------------------------------------------------

export async function makeChannel(ctx: ChatCtx, input: { threadId: string; personId: string; name?: string }) {
  ensure(ctx.db);
  const typed = await lineWithoutKeys(ctx, input.name ?? "");
  const src = threadBy(ctx.db, input.threadId);
  if (!src || !canSpeak(ctx, src)) raise(ctx, "validation.bad_input", "That chat does not exist or is not yours.");
  if (src.kind !== "chat" || src.channelId !== undefined)
    raise(ctx, "validation.bad_input", "Only a private chat becomes a channel.");
  const asker = askerOf(ctx);
  if (!input.personId.startsWith("usr_") || input.personId === asker)
    raise(ctx, "validation.bad_input", "Pick another person for the channel.");
  refuseGone(ctx, await notHere(ctx, [input.personId]));
  if (privateFork(ctx.db, src.id))
    raise(
      ctx,
      "validation.precondition_failed",
      "This is a copy of a chat that had other people in it, so it stays private to you and cannot become a channel.",
      { reason: "private_fork" },
    );

  let name: string;
  if (typed.trim() !== "") {
    name = cleanName(ctx, typed);
    if (channelByName(ctx.db, name))
      raise(ctx, "validation.bad_input", "A channel with that name already exists.", { name });
  } else {
    const base = cleanName(ctx, src.title ?? "Team chat");
    name = base;
    for (let n = 2; channelByName(ctx.db, name); n++) name = `${base} ${n}`;
  }

  const channelId = mintId("chn", ctx.now());
  const main = insertThread(ctx, {
    kind: "channel",
    title: name,
    starter: asker,
    channelId,
    // not under the chat it came from: what may be read of a chat is asked of the chat above it, and that one stays private. The old chat keeps the link (thread.promoted)
    recordId: src.recordId,
    folderId: src.folderId,
    listed: true,
    // and it is still no freer than that chat
    levelFrom: src.id,
  });
  carryFolderBy(ctx, src.id, main.id);
  const people = [
    ...new Set([asker, ...membersOf(ctx.db, src.id).filter((p) => !p.startsWith("agt_")), input.personId]),
  ];
  for (const p of people) addMember(ctx, main.id, p, p === asker ? "owner" : "member");
  // The chat's agents come along and listen: in a channel an agent answers when it is @mentioned.
  for (const a of agentsOf(ctx.db, src.id))
    addAgent(ctx, main.id, {
      agentId: a.agentId,
      mode: "listen",
      model: a.model,
      provider: a.provider,
      plain: a.plain,
      effort: a.effort,
      accountRef: a.accountRef,
      addedBy: asker,
    });
  const channel = insertChannel(ctx, {
    id: channelId,
    mainThread: main.id,
    name,
    visibility: "invite",
    folderId: src.folderId,
    recordId: src.recordId,
    createdBy: asker,
  });
  ctx.emit("channel.created", channel.id, {
    channelId: channel.id,
    name,
    visibility: "invite",
    ...(src.recordId !== undefined ? { recordId: src.recordId } : {}),
  });
  emitStarted(ctx, main);
  ctx.emit("thread.promoted", src.id, { threadId: src.id, channelId: channel.id, personId: input.personId });
  leaveChannelLine(ctx, src, main);
  return { channel: channelOut(ctx.db, channel) };
}

export async function channelsCreate(
  ctx: ChatCtx,
  input: {
    name: string;
    visibility: "public" | "invite";
    topic?: string;
    memberIds?: string[];
    agentIds?: string[];
    leadAgentId?: string;
    folderId?: string;
    recordId?: string;
    idempotencyKey?: string;
  },
) {
  ensure(ctx.db);
  const typed = await lineWithoutKeys(ctx, input.topic ?? "");
  const name = cleanName(ctx, await lineWithoutKeys(ctx, input.name));
  if (channelByName(ctx.db, name))
    raise(ctx, "validation.bad_input", "A channel with that name already exists.", { name });
  mustSeePlace(ctx, input, true);
  const has = input.recordId === undefined ? null : channelOfRecord(ctx.db, input.recordId);
  if (has) {
    const main = threadBy(ctx.db, has.mainThread);
    // who can see the record but not its channel is not told that there is one
    if (main && canSpeak(ctx, main))
      raise(ctx, "validation.bad_input", "That record already has a channel.", { recordId: input.recordId });
    raise(ctx, "validation.bad_input", "This record can't get a channel from you.", { recordId: input.recordId });
  }
  const memberIds = uniqueIds(ctx, input.memberIds, "usr_", "a person");
  const agentIds = uniqueIds(ctx, input.agentIds, "agt_", "an agent");
  await refuseUnseenAgents(ctx, agentIds);
  // a projects chat holds whoever the project holds: who may be on it is the projects own rule
  if (ctx.callerModule !== "projects") refuseGone(ctx, await notHere(ctx, memberIds.filter((p) => p !== askerOf(ctx))));
  const topic = typed.trim() || undefined;
  if (topic !== undefined && topic.length > 250)
    raise(ctx, "validation.bad_input", "A topic can be at most 250 characters.");

  const asker = askerOf(ctx);
  const channelId = mintId("chn", ctx.now());
  const main = insertThread(ctx, {
    kind: "channel",
    title: name,
    starter: asker,
    channelId,
    recordId: input.recordId,
    folderId: input.folderId,
    listed: true,
    // a channel an agent makes is no freer than the chat it was made in
    levelFrom: ctx.principal.kind === "agent" ? ctx.thread : undefined,
  });
  keepFolderBy(ctx, main.id, input.folderId);
  if (asker.startsWith("usr_")) addMember(ctx, main.id, asker, "owner");
  for (const p of memberIds) addMember(ctx, main.id, p);
  // Agents are invited as listeners: in a channel they answer when asked, and act unmentioned only where "watches this channel" is on.
  for (const agentId of agentIds)
    addAgent(ctx, main.id, { agentId, mode: agentId === input.leadAgentId ? "lead" : "listen", addedBy: asker });
  const channel = insertChannel(ctx, {
    id: channelId,
    mainThread: main.id,
    name,
    topic,
    visibility: input.visibility,
    folderId: input.folderId,
    recordId: input.recordId,
    createdBy: asker,
  });
  ctx.emit("channel.created", channel.id, {
    channelId: channel.id,
    name,
    visibility: input.visibility,
    ...(input.recordId !== undefined ? { recordId: input.recordId } : {}),
  });
  emitStarted(ctx, main);
  return { channel: channelOut(ctx.db, channel) };
}

// ---- blocks that park a turn ------------------------------------------------------------------------------------------------------------------------

const onlyPeople = (ctx: ChatCtx): void => {
  if (ctx.principal.kind !== "person")
    raise(ctx, "validation.precondition_failed", "A person answers this, not an agent.");
};

/**
 * The answer card (ui/blocks QuestionBlock) sends `{ keys, text? }`; the stored shape is a key (single), a list of keys (multi) or text (free), with typed text as `{ other }`. Both reach the same stored answer,
 * so the agent reads one shape whichever surface answered.
 */
export function canonicalAnswer(mode: string, answer: unknown): unknown {
  if (
    answer === null ||
    typeof answer !== "object" ||
    Array.isArray(answer) ||
    !Array.isArray((answer as { keys?: unknown }).keys)
  )
    return answer;
  const { keys, text } = answer as { keys: unknown[]; text?: unknown };
  const typed = typeof text === "string" && text.trim() !== "" ? text.trim() : "";
  if (mode === "free") return typed;
  if (mode === "single") return keys.length > 0 ? keys[0] : typed !== "" ? { other: typed } : [];
  return [...keys, ...(typed !== "" ? [{ other: typed }] : [])];
}

/** Does `answer` fit the question? single: one option (or free text where Other is on); multi: a list of options; free: text. */
function answerFits(data: Record<string, unknown>, answer: unknown): boolean {
  const mode = String(data["mode"] ?? "free");
  const keys = Array.isArray(data["options"])
    ? (data["options"] as Array<{ key?: unknown }>).map((o) => String(o.key))
    : [];
  // a Mount card hands back what was mounted as words, so a question made only of mount sources always takes words
  const other = data["allowOther"] === true || (keys.length > 0 && keys.every((k) => k.startsWith("mount:")));
  const text = (v: unknown): v is string => typeof v === "string" && v.trim() !== "";
  const otherText = (v: unknown): boolean =>
    other &&
    (text(v) ||
      (typeof v === "object" && v !== null && !Array.isArray(v) && text((v as Record<string, unknown>)["other"])));
  if (mode === "free") return text(answer);
  if (mode === "single") return (typeof answer === "string" && keys.includes(answer)) || otherText(answer);
  if (!Array.isArray(answer) || answer.length === 0) return false;
  return answer.every((a) => (typeof a === "string" && keys.includes(a)) || otherText(a));
}

export async function answerBlock(ctx: ChatCtx, input: { threadId: string; blockId: string; answer: unknown }) {
  ensure(ctx.db);
  const block = blockBy(ctx.db, input.blockId);
  const t = threadBy(ctx.db, input.threadId);
  if (!block || !t || block.thread !== t.id || !(canSpeak(ctx, t) || answersForTask(ctx)))
    raise(ctx, "validation.not_found", "That question does not exist.");
  onlyPeople(ctx);
  if (block.type !== "question")
    raise(ctx, "validation.precondition_failed", "Approve or send back a plan with its own buttons.");
  const typed = canonicalAnswer(String((block.data as Record<string, unknown>)["mode"] ?? "free"), input.answer);
  // Answering twice with the same answer is the same answer (an offline resend); a different one comes too late.
  const decided = (was: unknown, now: unknown): { ok: true } => {
    if (JSON.stringify(was) === JSON.stringify(now)) return { ok: true };
    return raise(ctx, "validation.precondition_failed", ALREADY_DECIDED, { reason: "closed" });
  };
  if (block.state === "done") return decided(block.answer, await valueWithoutKeys(ctx, typed));
  if (!answerFits(block.data, typed)) raise(ctx, "validation.bad_input", "That answer does not fit the question.");
  // a sign-in card is answered by the people who may take that computer over, not by whoever else is in the chat (rc.44)
  const card = (block.data as { card?: { kind?: unknown; agentId?: unknown } }).card;
  if (
    card?.kind === "signin" &&
    typeof card.agentId === "string" &&
    !(await signinPeople(ctx, block.data as Record<string, unknown>)).includes(askerOf(ctx))
  )
    raise(ctx, "permission.no_grant", "Only the person who can sign in there can answer this.", {
      reason: "not_a_taker",
    });
  // a Trust this folder card is answered by the person it asks, nobody else (folder-trust.ts)
  const trust = folderAsk(ctx, block.id);
  if (trust) mustBeAsked(ctx, trust);
  const given = await valueWithoutKeys(ctx, typed);
  // somebody else may have answered, or taken the question away, while a key was being kept
  const now = blockBy(ctx.db, block.id);
  if (!now) raise(ctx, "validation.not_found", "That question does not exist.");
  if (now.state === "done") return decided(now.answer, given);

  const by = askerOf(ctx);
  ctx.db.run(
    "UPDATE chat_block SET state = 'done', answer = ?, answeredBy = ?, answeredAt = ? WHERE id = ?",
    JSON.stringify(given),
    by,
    ctx.now(),
    block.id,
  );
  patchBlockInMessage(ctx.db, block.message, block.id, (b) => ({
    ...b,
    state: "done",
    data: { ...(b["data"] as Record<string, unknown>), answer: given, answeredBy: by, answeredAt: ctx.now() },
  }));
  // The engine reads block.answered and queues a wake, so the parked turn continues in the same thread.
  ctx.emit("block.answered", t.id, { threadId: t.id, blockId: block.id, by });
  // The agent that asked hears the answer as the person's own message, naming it, which wakes it the way any message does (a CLI engine has no parked call to resume). The words name each pick and its key.
  const data = block.data as { options?: Array<{ key?: unknown; label?: unknown }> };
  const label = (k: unknown): string => {
    const o = (data.options ?? []).find((x) => String(x.key) === String(k));
    return o && typeof o.label === "string" ? `${o.label} (${String(k)})` : String(k);
  };
  const picks = (Array.isArray(given) ? given : [given])
    .map((a) => (a !== null && typeof a === "object" ? String((a as { other?: unknown }).other ?? "") : label(a)))
    .filter((x) => x !== "");
  // a folder's card held the first message back, so a no wakes the agent too; a yes for a card that no longer says what was written wakes nobody
  if (trust && !keepTrust(ctx, trust, block.data as Record<string, unknown>, given) && given !== "no") return { ok: true };
  if (picks.length > 0) await tellAgent(ctx, t, block, `Answered: ${picks.join(", ")}${trust ? ". Now answer the message above that was waiting for this." : ""}`);
  return { ok: true };
}

export interface PlanEdit {
  stepId: string;
  text?: string;
  remove?: boolean;
}

export async function approvePlan(ctx: ChatCtx, input: { threadId: string; planId: string; edits?: PlanEdit[] }) {
  ensure(ctx.db);
  let plan = planBy(ctx.db, input.planId);
  const t = threadBy(ctx.db, input.threadId);
  if (!plan || !t || plan.thread !== t.id || !(canSpeak(ctx, t) || answersForTask(ctx)))
    raise(ctx, "validation.not_found", "That plan does not exist.");
  onlyPeople(ctx);
  const asked = input.edits ?? [];
  const words = plan.state === "proposed" ? await allWithoutKeys(ctx, asked.map((e) => e.text ?? "")) : [];
  const edits = asked.map((e, i) => (e.text === undefined ? e : { ...e, text: words[i] ?? "" }));
  // as it is now: it may have been decided while a key was being kept
  plan = planBy(ctx.db, plan.id) ?? raise(ctx, "validation.not_found", "That plan does not exist.");
  const view = (steps: PlanStep[]) => ({ planId: plan.id, state: plan.state, steps });
  if (plan.state === "approved" && edits.length === 0) return { plan: view(plan.steps) };
  if (plan.state !== "proposed")
    raise(ctx, "validation.precondition_failed", ALREADY_DECIDED, { reason: "closed", state: plan.state });

  let steps = plan.steps.map((s) => ({ ...s }));
  for (const e of edits) {
    const i = steps.findIndex((s) => s.stepId === e.stepId);
    if (i < 0) raise(ctx, "validation.bad_input", "That step is not in this plan.", { stepId: e.stepId });
    if (e.remove === true) {
      steps = steps.filter((s) => s.stepId !== e.stepId);
      continue;
    }
    if (e.text !== undefined) {
      if (e.text.trim() === "") raise(ctx, "validation.bad_input", "A step needs words.", { stepId: e.stepId });
      steps[i] = { ...steps[i]!, text: e.text.trim() };
    }
  }
  if (steps.length === 0) raise(ctx, "validation.bad_input", "A plan needs at least one step. Send it back instead.");

  const by = askerOf(ctx);
  const now = ctx.now();
  ctx.db.run(
    "UPDATE chat_plan SET state = 'approved', steps = ?, decidedBy = ?, decidedAt = ? WHERE id = ?",
    JSON.stringify(steps),
    by,
    now,
    plan.id,
  );
  ctx.db.run(
    "UPDATE chat_block SET state = 'done', answer = ?, answeredBy = ?, answeredAt = ? WHERE id = ?",
    JSON.stringify({ approved: true, edited: edits.length > 0 }),
    by,
    now,
    plan.block,
  );
  // Approving ends plan mode for the thread: it goes to Auto, the agent may now change things, and the steps tick off as they finish. A chat on any other level keeps it.
  ctx.db.run("UPDATE chat_thread SET modePlan = CASE WHEN modePlan = 1 THEN 2 ELSE modePlan END, updated_at = ? WHERE id = ?", now, t.id);
  const block = blockBy(ctx.db, plan.block);
  if (block)
    patchBlockInMessage(ctx.db, block.message, block.id, (b) => ({
      ...b,
      state: "done",
      data: { ...(b["data"] as Record<string, unknown>), steps, state: "approved" },
    }));
  ctx.emit("plan.approved", t.id, { planId: plan.id, threadId: t.id, edited: edits.length > 0, by });
  ctx.emit("block.answered", t.id, { threadId: t.id, blockId: plan.block, by });
  if (block)
    await tellAgent(
      ctx,
      t,
      block,
      edits.length > 0 ? "Plan approved, with my edits. Go ahead." : "Plan approved. Go ahead.",
    );
  return { plan: { planId: plan.id, state: "approved", steps } };
}
