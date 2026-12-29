// Chat finish (P-L2_26): the limits the four handler groups of P-L2_24 reported, each fixed by wrapping the group's own function.
//   chat.recent           real unread counts (the read cursor of threads.mark_read), the unread filter, nextUnread and the Threads row's count.
//   chat.composer.suggest the / table: the commands chat itself runs.
//   chat.open_tab         respects the person's tab setting (chat.agent_tabs) answers no_device when none of their devices is online, and says opened only when
//                         the chat is on their screen.
//   question, plan, helper and handoff messages in a thread that is already sealed: refused, because the server writes them in plain text and a sealed thread takes only envelopes of its own key.
// index.ts spreads g26Handlers after the groups, so these replace the group's entries of the same name.
import { CHAT_COMMANDS } from "../../../lib/chat-commands.ts";
import { awaitOpened, isViewing } from "../../../lib/chat-viewing.ts";
import { askerOf, ensure, raise, threadBy } from "../projections.ts";
import type { ChatCtx } from "../projections.ts";
import { composerSuggest, openTab, recent } from "./g24c.ts";
import { unreadOf } from "./g24a.ts";
import { mutedOf } from "./follow.ts";
import { handoff, helperStart, planPropose, questionAsk } from "./g24d.ts";
import { refuseClosedWords } from "./card-check.ts";
import { canSpeak, isDirect, mayView, rootOf, seesSpace } from "./may-read.ts";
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
  input: { threadId: string; targetType: string; targetId: string; title?: string; why?: string },
) {
  const offer = !!input.why?.trim();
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
    return screen && (await screen.done()) ? { opened: true } : { opened: false, reason: "not_on_screen" as const };
  } finally {
    screen?.cancel();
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
  "chat.question.ask": refuseWhenSealed(refuseClosedWords(questionAsk)),
  "chat.plan.propose": refuseWhenSealed(refuseClosedWords(planPropose)),
  "chat.helper.start": refuseWhenSealed(helperStart),
  "chat.handoff": refuseWhenSealed(handoff),
};
