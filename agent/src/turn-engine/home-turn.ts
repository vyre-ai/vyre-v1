// A job typed on Home is done in a thread of its own. What the turn engine must keep about it stands in `about` of the queue row, so it outlives a server that stops:
//   home               the agent has only talked and read for these words: the turn can simply be run again
//   home.opening       the agent wants to do its first real act, and the chat is asked for the job's own thread: run again, it asks first
//   job:<main>:<msg>   the row in the job's own thread, naming the words on Home it came from
//   (nothing)          the job stays in the main chat, or was never one: a turn like any other
import type { QueueItem, StoredMessage } from "./types.ts";

export const HOME = "home";
export const HOME_OPENING = "home.opening";
/** The main chat remembers, so words from Home must not be taken for the next step of the older talk. */
export const HOME_NOTE =
  "The person typed this on Home, not in this chat, so it may be a new subject. Answer what it says. Bring up older talk or work only when this message is about it.";
/** Why the turn on Home ended when its job got a thread: it is nobody's Stop, and the chat says nothing of it. */
export const OWN_THREAD = "own_thread";

const JOB = "job:";
export const jobAbout = (threadId: string, messageId: string): string => `${JOB}${threadId}:${messageId}`;
export function jobOf(about: string | undefined): { threadId: string; messageId: string } | null {
  if (!about?.startsWith(JOB)) return null;
  const rest = about.slice(JOB.length);
  const cut = rest.lastIndexOf(":");
  return cut < 1 ? null : { threadId: rest.slice(0, cut), messageId: rest.slice(cut + 1) };
}

/** The words on Home that these words in a job's thread were taken from, or null: they are one order. */
export const saidOnHomeAs = (rows: readonly QueueItem[], messageId: string): string | null =>
  rows.map((r) => (r.messageId === messageId ? jobOf(r.about) : null)).find((j) => j !== null)?.messageId ?? null;

/** Nothing was done yet for these words on Home. */
export const isHome = (about: string | undefined): boolean => about === HOME || about === HOME_OPENING;

const OPEN: ReadonlySet<string> = new Set(["queued", "running", "stopping"]);
/** Words typed on Home whose job has not left it, as far as is known here: the next thing said on Home is no answer to them. The newest ones; an order does not live longer than a day. */
export const waitingOnHome = (rows: readonly QueueItem[]): string[] => [
  ...new Set(rows.flatMap((r) => (r.messageId !== null && isHome(r.about) && (OPEN.has(r.state) || r.stopReason === OWN_THREAD) ? [r.messageId] : [])).slice(-200)),
];

const newest = (rows: readonly QueueItem[], messageId: string, agentId: string): QueueItem | undefined =>
  rows.findLast((r) => r.messageId === messageId && r.agentId === agentId);

/** The same words lined up again (a Retry, a stop and send) are still what they were. */
export function aboutAgain(rows: readonly QueueItem[], messageId: string, agentId: string): string | undefined {
  const about = newest(rows, messageId, agentId)?.about;
  return isHome(about) || jobOf(about) ? about : undefined;
}

/** Ends that are no wish of anybody to stop the job. */
const GOES_ON: ReadonlySet<string> = new Set([OWN_THREAD, "closing", "lease", "paused"]);

/** Stopped on Home in the moment its thread was being opened: the job must not start there. The reason, or null. `rows` are those of the main chat. */
export function stoppedOpening(rows: readonly QueueItem[], messageId: string, agentId: string): string | null {
  const row = newest(rows, messageId, agentId);
  if (row?.about !== HOME_OPENING || (row.state !== "stopping" && row.state !== "cancelled")) return null;
  const why = row.stopReason ?? "stop";
  return GOES_ON.has(why) ? null : why;
}

/** The agent's newest turn here ended because its job got a thread: a late call of that turn's program is not let through. */
export const leftForThread = (rows: readonly QueueItem[], agentId: string): boolean =>
  rows.findLast((r) => r.agentId === agentId && r.turnId !== undefined)?.stopReason === OWN_THREAD;

export const MOVED_MARK = "(This has its own thread now, and is done there.)";
export const MOVED_NOTE =
  "Some requests in this chat were given a thread of their own, where you are doing them. Do not do them here as well, and do not say they are done.";

/** The words that got a thread of their own, each followed by a line of the agent's that says so: the next turn on Home must not take them for something still to do. */
export function withoutMoved(history: readonly StoredMessage[], rows: readonly QueueItem[], agentId: string): { history: StoredMessage[]; moved: boolean } {
  const last = new Map<string, QueueItem>();
  for (const r of rows) if (r.agentId === agentId && r.messageId !== null) last.set(r.messageId, r);
  let moved = false;
  const out = history.flatMap((m): StoredMessage[] => {
    if (last.get(m.id)?.stopReason !== OWN_THREAD) return [m];
    moved = true;
    return [m, { id: `${m.id}:moved`, threadId: m.threadId, threadSeq: m.threadSeq, author: { kind: "agent", id: agentId }, mentions: [], depth: m.depth, body: MOVED_MARK }];
  });
  return { history: out, moved };
}

/** What the agent hears whose act is not let go. */
export const ACT_MOVED = "Not done here. This job has its own thread now and is done there. Stop here.";
export const ACT_STOPPED = "Not done. This was stopped.";
export const ACT_LATER = "Not done. The place for this job could not be opened just now. Try once more, and if it fails again say so.";
