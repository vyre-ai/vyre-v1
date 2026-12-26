
import type { CapMap } from "../../../../../../generated/types.ts";

export type RecentOut = CapMap["chat.recent"]["out"];
export type RecentItem = RecentOut["today"][number];
export type Channel = CapMap["channels.list"]["out"]["channels"][number];
export type Agent = CapMap["agents.list"]["out"]["agents"][number];
export type NeedsItem = CapMap["tasks.needs_you"]["out"]["items"][number];
export const LOCAL_PREFIX = "local_";

export type GroupKey = "starred" | "today" | "yesterday" | "earlier";
export const GROUPS: readonly { key: GroupKey; label: string }[] = [
  { key: "starred", label: "Starred" },
  { key: "today", label: "Today" },
  { key: "yesterday", label: "Yesterday" },
  { key: "earlier", label: "Earlier" },
];

/** A recent row as the sidebar draws it. `person` marks a chat with one person; `local` marks one made on this device that the server has not answered yet. */
export interface ChatRow {
  threadId: string;
  title: string;
  who: string;
  /** The agent's id when the chat is with an agent: the face is seeded by it. */
  whoId?: string | undefined;
  kind: "person" | "agent";
  /** A group chat: up to three of its agents, drawn as stacked faces. Absent for a chat with one. */
  members?: { id: string; name: string }[] | undefined;
  unread: number;
  /** New replies, to messages you follow, in this chat: its row is bold with this count. */
  repliesUnread?: number | undefined;
  working: boolean;
  /** Something in this chat waits on you: the amber ring. */
  waiting?: boolean;
  starred: boolean;
  lastAt: number;
  local: boolean;
  /** In my Archived section: the row menu offers Unarchive and the list keeps it quiet. */
  archived?: boolean;
  /** A chat with no agent is with other people (a direct message): the menu offers Leave chat, not Delete chat. */
  withPeople?: boolean;
  /** A direct message: no agent and exactly one other person. It lives under People, not in Recent. A people-only group chat is not one. */
  direct?: boolean;
  /** A chat with one agent and nobody else: its unread is also the agent row's, so the agent row shows it only while this row is not drawn. */
  solo?: boolean;
  /** A goal's own chat: its Goal row opens it, so it is not listed again among the chats. */
  goalId?: string;
  /** I muted it: it does not shout (no unread on the row, nothing toward the totals) and it sits at the end of its group. */
  muted?: boolean;
}

// ---------------------------------------------------------------- unread, everywhere a conversation shows

/** The chats of the day groups once each (an archived chat is quiet: it counts nowhere until it comes back). */
function liveItems(recent: RecentOut): RecentItem[] {
  const seen = new Set<string>();
  const out: RecentItem[] = [];
  for (const g of GROUPS)
    for (const i of recent[g.key])
      if (!seen.has(i.threadId)) {
        seen.add(i.threadId);
        out.push(i);
      }
  return out;
}

/** What I muted, as the sidebar asks it: a chat or channel thread, a channel, a person or an agent. Absent: nothing is muted. */
export type MutedFn = (kind: "thread" | "channel" | "person" | "agent", id: string) => boolean;
const NONE_MUTED: MutedFn = () => false;

/**
 * The one unread total (lane l-polish): new messages in my chats, my channels and the replies I follow, each counted once, and nothing from what I muted. The rail's Chats dot, the Unread filter and
 * the list all read this rule, so no number disagrees with another.
 */
export function unreadTotal(
  recent: RecentOut | null,
  channels: readonly Pick<Channel, "unread" | "channelId" | "mainThreadId">[],
  muted: MutedFn = NONE_MUTED,
): number {
  let n = 0;
  if (recent) {
    for (const i of liveItems(recent)) if (!muted("thread", i.threadId)) n += i.unread + (i.repliesUnread ?? 0);
  }
  for (const c of channels) if (!muted("channel", c.channelId) && !muted("thread", c.mainThreadId)) n += c.unread;
  return n;
}

/** Is anything new for me in Chats: a chat, a channel, or a thread I am in, not counting what I muted. The rail's Chats dot. */
export function anyUnread(
  recent: RecentOut | null,
  channels: readonly Pick<Channel, "unread">[],
  muted: MutedFn = NONE_MUTED,
): boolean {
  if (recent && ((recent as { threadsUnread?: number }).threadsUnread ?? 0) > 0) return true;
  return unreadTotal(recent, channels as readonly Pick<Channel, "unread" | "channelId" | "mainThreadId">[], muted) > 0;
}

/** Retry on a failed row: ask the Space's live reads to read again (the remote hooks have `invalidate`; a stand-in without it has nothing to re-ask). True when a re-read was asked for. */
export function refetch(screens: object): boolean {
  const f = (screens as { invalidate?: (o?: { now?: boolean }) => void }).invalidate;
  if (typeof f !== "function") return false;
  f.call(screens, { now: true }); // the person's own action: read at once, never held for the quiet time
  return true;
}

// ---------------------------------------------------------------- a new chat is a local row first

let localSeq = 0;

/** The row a new chat shows the moment it is asked for, before chat.start answers (budget: ready in under 100 ms). */
export function newLocalRow(who: string, kind: "person" | "agent", now: number): ChatRow {
  return {
    threadId: `${LOCAL_PREFIX}${++localSeq}`,
    title: "New chat",
    who,
    kind,
    unread: 0,
    working: false,
    starred: false,
    lastAt: now,
    local: true,
  };
}

/** One idempotency key per local row, so a retry after a dropped answer starts the same chat. */
export function startKey(row: ChatRow): string {
  return `chat.start:${row.threadId}`;
}
