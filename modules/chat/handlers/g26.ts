// Chat finish (P-L2_26): the limits the four handler groups of P-L2_24 reported, each fixed by wrapping the group's own function.
//   chat.recent           real unread counts (the read cursor of threads.mark_read), the unread filter, nextUnread and the Threads row's count.
//   chat.composer.suggest the / table: the commands chat itself runs.
//   chat.open_tab         respects the person's tab setting (chat.agent_tabs) answers no_device when none of their devices is online, and says opened only when
//                         the chat is on their screen.
//   question, plan, helper and handoff messages in a thread that is already sealed: refused, because the server writes them in plain text and a sealed thread takes only envelopes of its own key.
// index.ts spreads g26Handlers after the groups, so these replace the group's entries of the same name.
import { CHAT_COMMANDS } from "../../../lib/chat-commands.ts";
import { awaitOpened, besideOf, isViewing } from "../../../lib/chat-viewing.ts";
import { agentsOf, askerOf, ensure, raise, threadBy } from "../projections.ts";
import type { ChatCtx } from "../projections.ts";
import { composerSuggest, openTab, recent } from "./g24c.ts";
import { unreadOf } from "./g24a.ts";
import { mutedOf } from "./follow.ts";
import { handoff, helperStart, planPropose, questionAsk } from "./g24d.ts";
import { refuseClosedWords } from "./card-check.ts";
import { canSpeak, isDirect, mayView, peopleIn, rootOf, seesSpace } from "./may-read.ts";
import { ensurePrivate, sealedBy } from "./private.ts";

type Row = Record<string, unknown>;

// ---- recent -----------------------------------------------------------------------------------------------------------------------------------------

type Section = "starred" | "today" | "yesterday" | "earlier" | "archived";
const SECTIONS: readonly Section[] = ["starred", "today", "yesterday", "earlier", "archived"];
/** How many of my inline threads the Threads count looks at, newest first: the same cap the Threads page lists. */
const THREADS_MAX = 100;

export async function recentWithUnread(
  ctx: ChatCtx,
  input: { filter?: "all" | "unread" | "people" | "agents"; limit?: number; max?: number },
) {
  const asker = askerOf(ctx);
  const filter = input.filter ?? "all";
  // The group's function knows the listing rules; the unread filter is applied here on the counts it cannot see.
  const base = (await recent(ctx, {
    filter: filter === "unread" ? "all" : filter,
    ...(input.max !== undefined ? { max: input.max } : {}),
    ...(input.limit !== undefined ? { limit: input.limit } : {}),
  })) as Record<Section, Row[]> & {
    nextUnread: string | null;
  };
  // what is new in the replies to messages I follow (the inline threads I am in: a reply or a mention joins me), counted by the same read cursor. A task's replies are the task's (Tasks shows
  // them, and its status lines are not conversation), and replies I muted stay quiet. The total is `threadsUnread`; each chat also carries the count of its own, for its bold row.
  let threadsUnread = 0;
  const muted = mutedOf(ctx, asker);
  const mine = ctx.db.all(
    `SELECT id, parentThreadId FROM chat_thread WHERE kind = 'thread' AND deleted_at IS NULL AND (scopeType IS NULL OR scopeType <> 'task')
       AND id IN (SELECT thread FROM chat_thread_member WHERE principal = ? AND deleted_at IS NULL) ORDER BY rowid DESC LIMIT ?`,
    asker,
    THREADS_MAX,
  ) as Row[];
  const repliesIn = new Map<string, number>();
  const whole = seesSpace(ctx);
  for (const r of mine) {
    if (muted.has(String(r["id"]))) continue;
    if (!whole && !mayView(ctx, "thread", String(r["id"]))) continue;
    const n = unreadOf(ctx, String(r["id"]), asker);
    const t = n > 0 ? threadBy(ctx.db, String(r["id"])) : undefined;
    if (!t || !canSpeak(ctx, t)) continue; // a reply in a chat that closed to them is not news for them
    threadsUnread += n;
    if (n > 0 && r["parentThreadId"])
      repliesIn.set(String(r["parentThreadId"]), (repliesIn.get(String(r["parentThreadId"])) ?? 0) + n);
  }
  const out: Record<Section, Row[]> = { starred: [], today: [], yesterday: [], earlier: [], archived: [] };
  let nextUnread: string | null = null;
  for (const s of SECTIONS) {
    for (const row of base[s] ?? []) {
      const id = String(row["threadId"]);
      const unread = unreadOf(ctx, id, asker);
      const replies = repliesIn.get(id) ?? 0;
      if (filter === "unread" && unread === 0 && replies === 0) continue;
      out[s].push({ ...row, unread, ...(replies > 0 ? { repliesUnread: replies } : {}) });
      // an archived chat is quiet: its unread never picks the "next unread" chat
      if (nextUnread === null && (unread > 0 || replies > 0) && s !== "archived") nextUnread = id;
    }
  }
  return { ...out, nextUnread, threadsUnread };
}

// ---- composer ---------------------------------------------------------------------------------------------------------------------------------------

/** The commands the composer offers: the one list in lib/chat-commands.ts, which the app runs. Skills and plugin commands belong to other modules and are added by the app. */
const COMMANDS: ReadonlyArray<{ id: string; title: string; detail: string }> = CHAT_COMMANDS.map((c) => ({
  id: c.id,
  title: `/${c.id}`,
  detail: c.detail,
}));

export async function composerWithCommands(
  ctx: ChatCtx,
  input: { symbol: "@" | "#" | "/"; q: string; threadId?: string },
) {
  if (input.symbol !== "/") return composerSuggest(ctx, input);
  const q = input.q
    .trim()
    .replace(/^[@#/]+/, "")
    .toLowerCase();
  const items = COMMANDS.filter((c) => q === "" || c.id.includes(q)).map((c) => ({
    group: "Commands",
    kind: "command",
    id: c.id,
    title: c.title,
    detail: c.detail,
  }));
  return { items };
}

// ---- open_tab ---------------------------------------------------------------------------------------------------------------------------------------

/** A device counts as online when the server heard from it in the last two minutes (the same rule engine placement uses). */
const ONLINE_MS = 120_000;
/** What an app can open beside a chat. */
const OPENABLE: ReadonlySet<string> = new Set(["file", "page", "task", "project", "chat", "agent", "goal"]);
/** What an offer card can show large beside the chat. */
const OFFERABLE: ReadonlySet<string> = new Set(["file", "page"]);

export async function openTabChecked(
  ctx: ChatCtx,
  input: { threadId: string; targetType: string; targetId: string; title?: string; offer?: boolean; why?: string },
) {
  const offer = input.offer === true;
  if (ctx.principal.kind === "agent") {
    // The person's tab setting is about tabs opening by themselves; an offer opens nothing until pressed. A setting that cannot be read is the default, which is on.
    if (!offer) try {
      const s = (await ctx.call("settings.get", { key: "chat.agent_tabs" })) as { row?: { value?: unknown } } | null;
      if (s?.row?.value === false) return { opened: false, reason: "disabled_by_person" as const };
    } catch {
      /* the default is on */
    }
    // A tab opens on a screen: at least one of the person's devices must be there. An offer waits in the chat, so it needs none.
    if (!offer) try {
      const d = (await ctx.call("devices.mine", {})) as {
        devices?: Array<{ lastSeenAt?: number; revokedAt?: number }>;
      } | null;
      if (
        d?.devices !== undefined &&
        !d.devices.some(
          (x) => x.revokedAt === undefined && x.lastSeenAt !== undefined && ctx.now() - x.lastSeenAt <= ONLINE_MS,
        )
      ) {
        return { opened: false, reason: "no_device" as const };
      }
    } catch {
      /* devices cannot be read: do not turn a tab away on a guess */
    }
  }
  if (ctx.principal.kind !== "agent") return openTab(ctx, input);
  if (!(offer ? OFFERABLE : OPENABLE).has(input.targetType.trim())) return { opened: false, reason: "unknown_kind" as const };
  if (offer) return openTab(ctx, input, sealedThread(ctx, input.threadId));
  const person = askerOf(ctx);
  const thread = threadBy(ctx.db, input.threadId);
  const root = thread === null ? null : rootOf(ctx, thread).id;
  // "main" is the chat this thread hangs from: how a person is taken out of a thread.
  const targetId = input.targetType.trim() === "chat" && input.targetId.trim() === "main" ? (root ?? input.threadId) : input.targetId.trim();
  const onScreen = isViewing(person, input.threadId, ctx.now()) || (root !== null && isViewing(person, root, ctx.now()));
  // The line is in the chat either way, so it can be pressed later. "Opened" is only true when the screen itself says it opened it.
  const screen = onScreen ? awaitOpened(person, targetId) : null;
  try {
    await openTab(ctx, { ...input, targetId }, sealedThread(ctx, input.threadId));
    if (!screen) return { opened: false, reason: "not_on_screen" as const };
    // The chat is on their screen but it did not answer in time: it may still have opened.
    return (await screen.done()) ? { opened: true } : { opened: false, reason: "not_confirmed" as const };
  } finally {
    screen?.cancel();
  }
}

// ---- beside -----------------------------------------------------------------------------------------------------------------------------------------

/**
 * What the person this agent acts for has open beside this chat, and putting away what an agent opened there. In a chat other people read, or a sealed one, only what an agent opened here is
 * said: the rest of a person's screen is theirs. A name is given only for kinds an agent can open itself; the name of a mail or a web page is written by strangers.
 */
export async function besideLook(ctx: ChatCtx, input: { threadId: string; close?: string }) {
  if (ctx.principal.kind !== "agent") raise(ctx, "validation.bad_input", "Only an agent looks at what is beside a chat.");
  ensure(ctx.db);
  ensurePrivate(ctx.db);
  const t = threadBy(ctx.db, input.threadId);
  if (!t || !agentsOf(ctx.db, t.id).some((a) => a.agentId === ctx.principal.id))
    raise(ctx, "validation.not_found", "That chat does not exist or is not yours.");
  const person = askerOf(ctx);
  if (!person.startsWith("usr_")) raise(ctx, "validation.bad_input", "This agent is not acting for a person.");
  const root = rootOf(ctx, t);
  // What is beside one chat is never said in another: an agent that answers elsewhere could repeat a private chat's file names in front of others.
  const here = ctx.thread ? threadBy(ctx.db, ctx.thread) : null;
  if (!here || rootOf(ctx, here).id !== root.id) raise(ctx, "validation.bad_input", "Only the chat you are answering in can be looked beside.");
  const seen = besideOf(person, t.id, ctx.now()) ?? besideOf(person, root.id, ctx.now());
  if (seen === null) return { onScreen: false, beside: [], ...(input.close ? { closed: false, reason: "not_on_screen" as const } : {}) };
  const people = peopleIn(ctx, root);
  // one name listed is not one reader: a chat open to its project is read by everybody who sees the project (canSpeak, opensToProject)
  const open = root.projectId !== undefined && root.reach !== "people";
  const own = root.kind === "chat" && root.channelId === undefined && !open && people.length === 1 && people[0] === person && sealedBy(ctx.db, root.id) === null;
  const beside = seen
    .filter((b) => own || b.byAgent)
    .map((b) => ({
      targetType: b.targetType,
      targetId: b.targetId,
      ...(b.title && OPENABLE.has(b.targetType) ? { title: b.title } : {}),
      yours: b.byAgent === true,
    }));
  const close = input.close?.trim();
  if (!close) return { onScreen: true, beside };
  const found = beside.find((b) => b.targetId === close);
  if (!found?.yours) return { onScreen: true, beside, closed: false, reason: found ? ("not_yours" as const) : ("not_there" as const) };
  const said = awaitOpened(person, `closed:${close}`);
  try {
    await openTab(ctx, { threadId: t.id, targetType: found.targetType, targetId: close, ...(found.title ? { title: found.title } : {}) }, sealedThread(ctx, t.id), true);
    const closed = await said.done();
    return { onScreen: true, beside: closed ? beside.filter((b) => b !== found) : beside, closed, ...(closed ? {} : { reason: "not_confirmed" as const }) };
  } finally {
    said.cancel();
  }
}

// ---- the sealed-thread guard for messages the server writes ---------------------------------------------------------------------------------------------

/** True when the thread (or the chat it hangs from) is a private chat that has been sealed by its owner. */
export function sealedThread(ctx: ChatCtx, threadId: string): boolean {
  ensure(ctx.db);
  ensurePrivate(ctx.db);
  const t = threadBy(ctx.db, threadId);
  if (!t) return false;
  const root = rootOf(ctx, t);
  return !isDirect(ctx, root) && sealedBy(ctx.db, root.id) !== null;
}

/** The server writes these messages in plain text, so in a sealed thread they are refused (a client or a runtime that holds the key posts them sealed through chat.post). */
export function refuseWhenSealed<I extends { threadId: string }, O>(
  inner: (ctx: ChatCtx, input: I) => Promise<O>,
): (ctx: ChatCtx, input: I) => Promise<O> {
  return async (ctx, input) => {
    if (sealedThread(ctx, input.threadId)) {
      raise(
        ctx,
        "validation.bad_input",
        "This chat is sealed under your key, so the server cannot write this message in it. Post it from a device that holds the key.",
        { reason: "sealed_thread" },
      );
    }
    return inner(ctx, input);
  };
}

export const g26Handlers = {
  "chat.recent": recentWithUnread,
  "chat.composer.suggest": composerWithCommands,
  "chat.open_tab": openTabChecked,
  "chat.beside": besideLook,
  "chat.question.ask": refuseWhenSealed(refuseClosedWords(questionAsk)),
  "chat.plan.propose": refuseWhenSealed(refuseClosedWords(planPropose)),
  "chat.helper.start": refuseWhenSealed(helperStart),
  "chat.handoff": refuseWhenSealed(handoff),
};
