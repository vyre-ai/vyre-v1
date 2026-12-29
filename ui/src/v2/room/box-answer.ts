// In a chat with one agent, the writing box answers the one question or plan that waits: an answer of one's own, or what to change. With other people in the chat it stays a message box, so a note to a colleague never becomes an answer.
import { openAsks } from "./model.ts";
import { folderAsk } from "./folder.ts";
import { fullAsk } from "./account-full.ts";
import type { Message } from "./queries.ts";
import type { RoomState } from "./view.ts";

type Ask = Extract<Message, { k: "ask" }>;

/** The requests that wait above the box. */
export const waiting = (s: RoomState): Ask[] =>
  [...held(s), ...[fullAsk(s)].filter((a) => a !== null)];

const held = (s: RoomState): Ask[] =>
  s.view ? openAsks(s.view.messages.filter((m) => !(m.k === "ask" && (m.need || m.connect || m.access)) || !!s.holds[m.task ?? ""]?.need || !!s.holds[m.task ?? ""]?.connect || !!s.holds[m.task ?? ""]?.access), (t) => !!s.checking[t] || !!s.holds[t]?.closed) : [];

/** The card the box answers, and what the box says meanwhile; null when the box only sends messages. */
export function boxAnswer(s: RoomState): { ask: Ask; hint: string } | null {
  if (!s.head?.solo || s.guest) return null;
  // a thread's card is answered on the card: words typed here are for this chat
  const [ask, ...more] = waiting(s).filter((a) => !a.in);
  if (!ask || more.length) return null;
  const hint = hintFor(ask);
  return hint ? { ask, hint } : null;
}

/** What the box says while it answers this card; null when the card takes no words from the box. */
export function hintFor(ask: Ask): string | null {
  if (ask.plan) return "Or say what to change";
  const q = ask.q;
  if (!q?.other || q.signin || q.command || folderAsk(q)) return null;
  return q.options.length ? "Or say it in your own words" : "Your answer";
}
