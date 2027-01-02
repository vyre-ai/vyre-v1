// Reading and marking messages (spec 2.5, 3.2; ARCH 6.1, 7.2): the message list, one message, edit, delete, reactions, pins, Recent and the composer.
//   chat.messages.list / chat.message.get / chat.pins.list   reads of one thread, newest window first
//   chat.edit / chat.delete_message                          only the author; the row stays (deleted_at) for the audit trail
//   chat.react / chat.pin / chat.unpin                       markers on a message; a repeat changes nothing and emits nothing
//   chat.recent / chat.composer.suggest                      the sidebar and the @ # / tables, built from chat rows only
//   chat.open_tab                                            an agent opens a side tab for the person it acts for and leaves a line
// Private chats and Ask panes (enc=2) hold what the device gave the server: edit stores the new text as given, reads return it as stored, and Recent shows no preview of it.
import { withoutKeys } from "./pasted.ts";
import { unusedFirstThreads } from "./home-channel.ts";
import { orderedBy } from "./home-order.ts";
import { CARD_ANSWER, FOR_AGENT } from "./post.ts";
import { theirMain } from "./agent-main.ts";
import { earlierTalk } from "./earlier-talk.ts";
import { followWords } from "./fresh-context.ts";
import { heldAmong, onHold } from "../../../packages/contracts/src/legal-hold.ts";
import { refuseClosedWords } from "./card-check.ts";
import { threadHoldItem } from "./holds.ts";
import { forgetMentions, mentionsOf } from "./pace.ts";
import { plainWords } from "../../../lib/helper-result.ts";
import { attachReach } from "./reach-attach.ts";
import { attachCards } from "./record-cards.ts";
import { readFloor } from "./floor.ts";
import {
  agentsOf,
  askerOf,
  channelBy,
  encOf,
  ensure,
  insertMessage,
  lastMessage,
  lastMessages,
  membersOf,
  messageBy,
  messageOf,
  messageOut,
  mintId,
  raise,
  threadBy,
  together,
} from "../projections.ts";
import type { ChatCtx, MessageRec, ThreadRec } from "../projections.ts";
import { archivedIds } from "./archive-state.ts";
import { deliver } from "./post.ts";
import { canSpeak, closedSeats, isGuest, mayView, seesSpace } from "./may-read.ts";

type Row = Record<string, unknown>;
const MAX_BODY = 100_000;
/** One emoji (also without its variation mark), or one of a few fixed names. A guest may react and an agent reads it, so no word a person chooses may fit, not even a single one. */
const REACTION = /^(?:\p{RGI_Emoji}|\p{Extended_Pictographic}|\+1|-1|thumbs_up|thumbs_down|heart)$/v;
const MAX_REACTIONS = 50;
const DAY = 86_400_000;

/** The thread, if it exists and the caller may be in it. A private chat that is not yours does not exist for you. */
function openThread(ctx: ChatCtx, threadId: string): ThreadRec {
  ensure(ctx.db);
  const t = threadBy(ctx.db, threadId);
  if (!t || !canSpeak(ctx, t)) raise(ctx, "validation.not_found", "That chat does not exist or is not yours to open.");
  return t;
}

function messageIn(ctx: ChatCtx, t: ThreadRec, messageId: string): MessageRec {
  const m = messageBy(ctx.db, messageId);
  // a message from before the caller's reading floor is not theirs to act on or to learn about
  if (!m || m.thread !== t.id || m.createdAt < readFloor(ctx, t))
    raise(ctx, "validation.not_found", "That message is not in this chat.");
  return m;
}

// ---- reads ------------------------------------------------------------------------------------------------------------------------------------------

const forAgent = (m: { blocks: ReadonlyArray<{ type?: unknown }> }): boolean => m.blocks.some((b) => b.type === FOR_AGENT);

export async function messagesList(
  ctx: ChatCtx,
  input: { threadId: string; before?: number; after?: number; limit?: number },
) {
  const t = openThread(ctx, input.threadId);
  const limit = input.limit ?? 50;
  if (!Number.isInteger(limit) || limit < 1 || limit > 200)
    raise(ctx, "validation.bad_input", "The limit is a whole number from 1 to 200.");
  const { before, after } = input;
  // after alone reads forward from that number; everything else reads the newest window below `before` (or the newest of all).
  const forward = after !== undefined && before === undefined;
  const where = ["thread = ?", "deleted_at IS NULL"];
  const args: unknown[] = [t.id];
  // a person added without earlier messages (or an agent reading for them) reads from their start
  const floor = readFloor(ctx, t);
  if (floor > 0) {
    where.push("createdAt >= ?");
    args.push(floor);
  }
  if (after !== undefined) {
    where.push("threadSeq > ?");
    args.push(after);
  }
  if (before !== undefined) {
    where.push("threadSeq < ?");
    args.push(before);
  }
  const rows = ctx.db.all(
    `SELECT * FROM chat_message WHERE ${where.join(" AND ")} ORDER BY threadSeq ${forward ? "ASC" : "DESC"} LIMIT ?`,
    ...args,
    limit + 1,
  ) as Row[];
  const hasMore = rows.length > limit;
  // the screen of a person leaves out what is written for the agent; the turn of an agent reads it (origin engine)
  const screen = ctx.principal.kind === "person" && ctx.origin !== "engine";
  const page = rows.slice(0, limit).map(messageOf).filter((m) => !(screen && forAgent(m)));
  if (!forward) page.reverse();
  const enc = encOf(ctx.db, t);
  // each message's chips (chat.post kept them), so the app reads who it really mentioned, never names in its words
  const chips = mentionsOf(
    ctx,
    page.map((m) => m.id),
  );
  return {
    messages: await attachCards(
      ctx,
      await attachReach(
        ctx,
        page.map((m) => ({
          ...messageOut(m, enc, askerOf(ctx)),
          ...(chips.has(m.id) ? { mentions: chips.get(m.id)! } : {}),
        })),
      ),
    ),
    hasMore,
  };
}

export async function messageGet(ctx: ChatCtx, input: { threadId: string; messageId: string }) {
  const t = openThread(ctx, input.threadId);
  const m = messageIn(ctx, t, input.messageId);
  if (m.createdAt < readFloor(ctx, t)) raise(ctx, "validation.not_found", "That message is not in this chat.");
  const reached = await attachReach(ctx, [messageOut(m, encOf(ctx.db, t), askerOf(ctx))]);
  return { message: (await attachCards(ctx, reached))[0]! };
}

export async function pinsList(ctx: ChatCtx, input: { threadId: string }) {
  const t = openThread(ctx, input.threadId);
  const floor = readFloor(ctx, t);
  const rows = ctx.db.all(
    "SELECT * FROM chat_message WHERE thread = ? AND pinned = 1 AND createdAt >= ? AND deleted_at IS NULL ORDER BY threadSeq",
    t.id,
    floor,
  ) as Row[];
  const enc = encOf(ctx.db, t);
  return {
    messages: await attachCards(
      ctx,
      await attachReach(
        ctx,
        rows.map((r) => messageOut(messageOf(r), enc, askerOf(ctx))),
      ),
    ),
  };
}

// ---- edit and delete --------------------------------------------------------------------------------------------------------------------------------

function ownMessage(ctx: ChatCtx, m: MessageRec, what: string): void {
  if (m.author !== ctx.principal.id) raise(ctx, "permission.no_grant", `You can only ${what} a message you wrote.`);
}

export async function edit(ctx: ChatCtx, input: { threadId: string; messageId: string; body: string }) {
  const t = openThread(ctx, input.threadId);
  const m = messageIn(ctx, t, input.messageId);
  ownMessage(ctx, m, "edit");
  if (m.kind !== "text" && m.kind !== "agent")
    raise(ctx, "validation.bad_input", "Only a written message can be edited.");
  if (input.body.length > MAX_BODY)
    raise(ctx, "validation.bad_input", `A message can hold at most ${MAX_BODY} characters.`);
  if (input.body.trim() === "" && m.blocks.length === 0 && m.attachments.length === 0)
    raise(ctx, "validation.bad_input", "A message needs some text, a block or a file.");
  const enc = encOf(ctx.db, t);
  if (input.body === m.body) return { message: messageOut(m, enc, askerOf(ctx)) };
  if ((await heldAmong(ctx, [threadHoldItem(ctx, t.id)])).held.size > 0) onHold(ctx, "message", "edited"); // an edit writes over the old words, and nothing keeps them
  const body = await withoutKeys(ctx, input.body);
  const now = ctx.now();
  if (ctx.principal.kind === "person") ctx.db.run("INSERT INTO chat_message_past (message, body) VALUES (?, ?)", m.id, m.body);
  ctx.db.run(
    "UPDATE chat_message SET body = ?, editedAt = ?, version = version + 1, updated_at = ? WHERE id = ?",
    body,
    now,
    now,
    m.id,
  );
  followWords(ctx, m, body);
  ctx.emit("message.edited", t.id, { messageId: m.id, threadId: t.id });
  return { message: messageOut(messageBy(ctx.db, m.id)!, enc, askerOf(ctx)) };
}

export async function deleteMessage(ctx: ChatCtx, input: { threadId: string; messageId: string }) {
  const t = openThread(ctx, input.threadId);
  // A repeat finds the row already marked and answers the same.
  const row = (
    ctx.db.all("SELECT thread, author, body, deleted_at, createdAt FROM chat_message WHERE id = ?", input.messageId) as Row[]
  )[0];
  // a message from before the caller's reading floor is not found, not "yours to delete": the answer must not tell that it is there
  if (!row || String(row["thread"]) !== t.id || Number(row["createdAt"] ?? 0) < readFloor(ctx, t))
    raise(ctx, "validation.not_found", "That message is not in this chat.");
  if (String(row["author"]) !== ctx.principal.id)
    raise(ctx, "permission.no_grant", "You can only delete a message you wrote.");
  if (row["deleted_at"] !== null && row["deleted_at"] !== undefined) return { deleted: true };
  // a deleted order is no order (design part 28). First, and here: the engine may forget the message before it hears of this, and an order nobody can read any more must not stay
  // a guest gives no orders (the gate refuses them that step), so there is none to take back
  if (ctx.call && ctx.principal.kind === "person" && !isGuest(ctx, ctx.principal.id))
    await ctx.call("gate.grants.ask", { threadId: t.id, messageId: orderedBy(ctx, t.id, input.messageId), asked: [], takeBack: true });
  const now = ctx.now();
  ctx.db.run(
    "UPDATE chat_message SET deleted_at = ?, pinned = 0, version = version + 1, updated_at = ? WHERE id = ?",
    now,
    now,
    input.messageId,
  );
  forgetMentions(ctx, { message: input.messageId });
  followWords(ctx, { id: input.messageId, thread: t.id, body: String(row["body"]) }, null);
  ctx.emit("message.deleted", t.id, { messageId: input.messageId, threadId: t.id });
  // memory (rule 9): what it derived from this message goes with it. A memory that cannot be reached now is not a reason to keep the message from being deleted; the failure is logged.
  if (ctx.call) {
    try {
      await ctx.call("memory.source_removed", { threadId: t.id, messageId: input.messageId });
    } catch (e) {
      ctx.log.warn("memory was not told a message was deleted", {
        threadId: t.id,
        messageId: input.messageId,
        error: String((e as { message?: unknown })?.message ?? e),
      });
    }
  }
  return { deleted: true };
}

// ---- reactions and pins -----------------------------------------------------------------------------------------------------------------------------

export async function react(
  ctx: ChatCtx,
  input: { threadId: string; messageId: string; emoji: string; remove?: boolean },
) {
  const t = openThread(ctx, input.threadId);
  const m = messageIn(ctx, t, input.messageId);
  const emoji = input.emoji.trim();
  if (input.remove !== true && !REACTION.test(emoji)) raise(ctx, "validation.bad_input", "A reaction is one emoji.");
  const who = ctx.principal.id;
  const list = m.reactions.map((r) => ({ emoji: r.emoji, by: [...r.by] }));
  const entry = list.find((r) => r.emoji === emoji);
  const has = entry?.by.includes(who) ?? false;
  const remove = input.remove === true;
  if (remove === has) {
    if (remove) {
      entry!.by = entry!.by.filter((p) => p !== who);
    } else {
      if (!entry && list.length >= MAX_REACTIONS)
        raise(ctx, "validation.bad_input", `A message can carry at most ${MAX_REACTIONS} different reactions.`);
      if (entry) entry.by.push(who);
      else list.push({ emoji, by: [who] });
    }
    const next = list.filter((r) => r.by.length > 0);
    const now = ctx.now();
    ctx.db.run(
      "UPDATE chat_message SET reactions = ?, version = version + 1, updated_at = ? WHERE id = ?",
      JSON.stringify(next),
      now,
      m.id,
    );
    ctx.emit("message.reacted", t.id, { messageId: m.id, threadId: t.id, emoji, removed: remove });
    return { reactions: next };
  }
  return { reactions: list.filter((r) => r.by.length > 0) };
}

function setPinned(ctx: ChatCtx, input: { threadId: string; messageId: string }, pinned: boolean) {
  const t = openThread(ctx, input.threadId);
  const m = messageIn(ctx, t, input.messageId);
  if (m.pinned !== pinned) {
    const now = ctx.now();
    ctx.db.run(
      "UPDATE chat_message SET pinned = ?, version = version + 1, updated_at = ? WHERE id = ?",
      pinned ? 1 : 0,
      now,
      m.id,
    );
    ctx.emit("message.pinned", t.id, { messageId: m.id, threadId: t.id, pinned });
  }
  return { pinned };
}
export async function pin(ctx: ChatCtx, input: { threadId: string; messageId: string }) {
  return setPinned(ctx, input, true);
}
export async function unpin(ctx: ChatCtx, input: { threadId: string; messageId: string }) {
  return setPinned(ctx, input, false);
}

// ---- Recent -----------------------------------------------------------------------------------------------------------------------------------------

const RECENT_MAX = 100;
const PREVIEW = 120;

/**
 * The threads the asker belongs to, newest activity first, in Today / Yesterday / Earlier (UTC days).
 * Read cursors, stars and the working pulse live with other capabilities (threads.mark_read and the engine), so unread is 0, starred false and working false here.
 */
/** `max` is for the sidebar read, which pages the whole list itself; the capability's own input has none, so a person or agent calling chat.recent still gets the latest RECENT_MAX. */
export async function recent(ctx: ChatCtx, input: { filter?: "all" | "unread" | "people" | "agents"; limit?: number; max?: number }) {
  ensure(ctx.db);
  const asker = askerOf(ctx);
  const filter = input.filter ?? "all";
  const threads = ctx.db.all(
    `SELECT * FROM chat_thread WHERE deleted_at IS NULL AND listed = 1 AND closedAt IS NULL AND kind IN ('chat', 'ask', 'channel')
       AND id IN (SELECT thread FROM chat_thread_member WHERE principal = ? AND deleted_at IS NULL) ORDER BY rowid DESC`,
    asker,
  ) as Row[];
  const rows: Array<{ lastAt: number; row: Record<string, unknown>; archived: boolean }> = [];
  const mine = archivedIds(ctx, asker);
  const whole = seesSpace(ctx);
  const shut = closedSeats(ctx, asker);
  const mains = new Map<string, string | null>();
  const lines: Array<{ row: Record<string, unknown>; kind: string; body: string; blocks?: unknown }> = [];
  const unused = unusedFirstThreads(ctx);
  for (const r of threads) {
    if (shut.has(String(r["id"])) || unused.has(String(r["id"]))) continue;
    const t = threadBy(ctx.db, String(r["id"]));
    if (!t) continue;
    // someone with no standing in the Space (a guest) lists a chat only while the access that let them in lasts
    if (!whole && !mayView(ctx, "thread", t.id)) continue;
    const agents = agentsOf(ctx.db, t.id).map((a) => a.agentId);
    const people = membersOf(ctx.db, t.id).filter((p) => !p.startsWith("agt_"));
    if (filter === "unread") continue;
    if (filter === "people" && people.length < 2) continue;
    if (filter === "agents" && agents.length === 0) continue;
    let last = lastMessage(ctx.db, t.id);
    const quiet = (m: NonNullable<typeof last>): boolean => forAgent(m) || m.blocks.some((b) => b["type"] === CARD_ANSWER);
    if (last && quiet(last)) last = lastMessages(ctx.db, t.id, 5).filter((m) => !quiet(m)).pop() ?? null;
    // a chat nobody has written in is not a chat yet: opening an agent makes the thread, and it should not pile up as "New chat" rows
    if (t.kind === "chat" && t.title === undefined && last === null && agents.length > 0 && people.length < 2) continue;
    const lastAt = last?.createdAt ?? t.createdAt;
    const title =
      t.title ??
      (t.channelId ? channelBy(ctx.db, t.channelId)?.name : undefined) ??
      (t.kind === "ask" ? "Ask" : "New chat");
    const row: Record<string, unknown> = {
      threadId: t.id,
      kind: t.kind,
      title,
      agents,
      unread: 0,
      working: false,
      starred: false,
      lastAt,
    };
    // a chat's other people (a channel's members are its own list): a direct message is named and counted by the one person it is with
    if (t.kind === "chat") row["people"] = people.filter((p) => p !== asker);
    // a goal's own chat says so: its door is the Goal row (lane l-polish L2)
    if (t.scopeType === "goal" && t.scopeId) row["goalId"] = t.scopeId;
    // the project a chat is about, and the one agent whose main chat with the asker this is: an agent\x27s page groups by both
    const projectId = t.projectId ?? (t.scopeType === "project" ? t.scopeId : undefined);
    if (projectId) row["projectId"] = projectId;
    const one = t.kind === "chat" && agents.length === 1 && people.every((p) => p === asker) ? agents[0]! : undefined;
    if (one) {
      if (!mains.has(one)) mains.set(one, theirMain(ctx, asker, one));
      if (mains.get(one) === t.id) {
        row["mainWith"] = one;
        const before = earlierTalk(ctx, t.id, readFloor(ctx, t)); // a sealed chat is never a main one, so its names never come here
        if (before && before.title !== row["title"]) row["before"] = before;
      }
    }
    // A sealed thread holds ciphertext: no preview of it.
    if (last && last.body.trim() !== "" && encOf(ctx.db, t) === 0) {
      lines.push({ row, kind: last.kind, body: last.body, blocks: last.blocks });
      row["previewBy"] = last.author;
    }
    rows.push({ lastAt, row, archived: mine.has(t.id) });
  }
  // the newest line can name a task or a file the asker may not open: one check for the whole list
  for (const l of await attachReach(ctx, lines)) l.row["preview"] = plainWords(l.body).trim().slice(0, PREVIEW);
  rows.sort((a, b) => b.lastAt - a.lastAt);
  const today = Math.floor(ctx.now() / DAY) * DAY;
  const out = {
    starred: [] as Row[],
    today: [] as Row[],
    yesterday: [] as Row[],
    earlier: [] as Row[],
    archived: [] as Row[],
  };
  // the chats I archived leave the day groups and wait in one section at the foot; the others in a group chat still see theirs where it was
  for (const { lastAt, row, archived } of rows.slice(0, input.max ?? input.limit ?? RECENT_MAX))
    (archived ? out.archived : lastAt >= today ? out.today : lastAt >= today - DAY ? out.yesterday : out.earlier).push(
      row,
    );
  return { ...out, nextUnread: null };
}

// ---- composer ---------------------------------------------------------------------------------------------------------------------------------------

const SUGGEST_MAX = 20;

/**
 * The tables behind the composer symbols, from chat rows only: @ the people and agents of the thread (or of the asker's threads), # the channels the asker can see.
 * Folders, records and files belong to other modules and / commands to the host; chat holds none of them, so they are not listed here.
 */
export async function composerSuggest(ctx: ChatCtx, input: { symbol: "@" | "#" | "/"; q: string; threadId?: string }) {
  ensure(ctx.db);
  const q = input.q
    .trim()
    .replace(/^[@#/]+/, "")
    .toLowerCase();
  const hit = (...s: Array<string | undefined>): boolean =>
    q === "" || s.some((x) => x !== undefined && x.toLowerCase().includes(q));
  const items: Array<{ group: string; kind: string; id: string; title: string; detail?: string }> = [];
  const asker = askerOf(ctx);
  if (input.symbol === "@") {
    let threadIds: string[];
    if (input.threadId !== undefined) threadIds = [openThread(ctx, input.threadId).id];
    else {
      const shut = closedSeats(ctx, asker);
      threadIds = (
        ctx.db.all("SELECT thread FROM chat_thread_member WHERE principal = ? AND deleted_at IS NULL", asker) as Row[]
      )
        .map((r) => String(r["thread"]))
        .filter((id) => !shut.has(id))
        .slice(0, 200);
    }
    const seen = new Set<string>();
    for (const id of threadIds) {
      for (const p of membersOf(ctx.db, id)) {
        if (p.startsWith("agt_") || seen.has(p) || !hit(p)) continue;
        seen.add(p);
        items.push({ group: "People", kind: "person", id: p, title: p });
      }
    }
    for (const id of threadIds) {
      for (const a of agentsOf(ctx.db, id)) {
        if (seen.has(a.agentId) || !hit(a.agentId)) continue;
        seen.add(a.agentId);
        items.push({ group: "Agents", kind: "agent", id: a.agentId, title: a.agentId });
      }
    }
  } else if (input.symbol === "#") {
    const rows = ctx.db.all("SELECT * FROM chat_channel WHERE archived = 0 ORDER BY name") as Row[];
    for (const r of rows) {
      const main = String(r["mainThread"]);
      const visible = String(r["visibility"]) === "public" || membersOf(ctx.db, main).includes(asker);
      const name = String(r["name"]),
        topic = r["topic"] === null || r["topic"] === undefined ? undefined : String(r["topic"]);
      if (!visible || !hit(name)) continue;
      items.push({
        group: "Channels",
        kind: "channel",
        id: String(r["id"]),
        title: name,
        ...(topic !== undefined ? { detail: topic } : {}),
      });
    }
  }
  return { items: items.slice(0, SUGGEST_MAX) };
}

// ---- open a side tab --------------------------------------------------------------------------------------------------------------------------------

/**
 * An agent opens a tab beside the chat for the person it acts for. tab.opened is delivered live to that person's devices; the thread keeps a line (a tab_opened block) so the tab can be opened again.
 * No person setting or device list is named by the contract for this, so the tab always opens. A sealed thread gets the tab type as its title: the real title stays out of a row the server cannot read.
 */
export async function openTab(
  ctx: ChatCtx,
  input: { threadId: string; targetType: string; targetId: string; title?: string; offer?: boolean; why?: string },
  locked?: boolean,
  /** The line says this was put away, and the screen closes it. */
  closed?: boolean,
) {
  const t = openThread(ctx, input.threadId);
  if (ctx.principal.kind !== "agent") raise(ctx, "validation.bad_input", "Only an agent opens a tab for a person.");
  // An agent that is not in this chat has no tab to open in it, and the answer is the same as for a chat that is not there.
  if (!agentsOf(ctx.db, t.id).some((a) => a.agentId === ctx.principal.id))
    raise(ctx, "validation.not_found", "That chat does not exist or is not yours to open.");
  const personId = askerOf(ctx);
  if (!personId.startsWith("usr_"))
    raise(ctx, "validation.bad_input", "A tab opens for a person, and this agent is not acting for one.");
  const targetType = input.targetType.trim(),
    targetId = input.targetId.trim();
  if (targetType === "" || targetId === "") raise(ctx, "validation.bad_input", "Say what to open: a type and an id.");
  const sealed = encOf(ctx.db, t) !== 0;
  const title = sealed ? targetType : input.title?.trim() || targetId;
  const agentId = ctx.principal.id;
  // An offer is a card the person presses: it opens nothing, so no device is told to. Only `offer` makes one (an agent gives a reason for an ordinary open too); `why` is the card's line.
  const offer = input.offer === true;
  const why = offer ? input.why?.replace(/\s+/g, " ").trim().slice(0, 120) || undefined : undefined;
  const blocks = [
    {
      type: "tab_opened",
      v: 1,
      id: mintId("blk", ctx.now()),
      data: { targetType, targetId, title, agentId, personId, ...(closed ? { closed: true } : {}), ...(offer ? { offer: true, ...(why && !(locked ?? sealed) ? { why } : {}) } : {}) },
      state: "done",
      traceId: ctx.trace.traceId,
    },
  ];
  together(ctx, () => {
    const m = insertMessage(ctx, t.id, { author: agentId, kind: "agent", body: "", blocks });
    if (!offer && !closed) ctx.emit("tab.opened", t.id, { threadId: t.id, personId, targetType, targetId, agentId });
    deliver(ctx, t, m, [], { kind: "agent", id: agentId }, { notify: false });
  });
  return offer ? { opened: false, reason: "offered" as const } : { opened: true };
}

export const g24cHandlers = {
  "chat.messages.list": messagesList,
  "chat.message.get": messageGet,
  "chat.edit": refuseClosedWords(edit),
  "chat.delete_message": deleteMessage,
  "chat.react": react,
  "chat.pin": pin,
  "chat.unpin": unpin,
  "chat.pins.list": pinsList,
  "chat.recent": recent,
  "chat.open_tab": openTab,
  "chat.composer.suggest": composerSuggest,
};
