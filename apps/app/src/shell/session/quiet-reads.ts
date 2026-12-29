// How often other people's changes may re-read the lists round the edges. Every change anywhere ticks every open app, and re-reading about 25 lists per tick per person kept a ten-person Space
// busy all the time (measured 23 Dec: a table took 12 s to open). What the person is looking at (the open chat, a table, a record) is not here: it re-reads on every tick. Their own actions re-read
// everything at once.
const LIST_QUIET_MS = 5_000;

const LISTS = [
  "access.groups.list",
  "access.principals.list",
  "agents.erased",
  "agents.list",
  "calendar.list_calendars",
  "channels.list",
  "chat.recent",
  "connections.list",
  "engine.now",
  "goals.list",
  "home.checklist",
  "identity.whoami",
  "mail.mailbox.list",
  "notifications.away.get",
  "notifications.list",
  "notifications.mute.list",
  "projects.list",
  "runs.count",
  "spaces.mine",
  "spaces.switcher",
  "tasks.count_needs_you",
  "tasks.needs_you",
  "telephony.number.list",
  "threads.list",
] as const;

export const QUIET_MS: Readonly<Record<string, number>> = {
  ...Object.fromEntries(LISTS.map((cap) => [cap, LIST_QUIET_MS])),
  // once a second is as fresh as a person can tell for the sidebar
  "chats.sidebar": 1_000,
};

// writes the app makes by itself (where the person is, what they have seen): not an action to answer at once
const HOUSEKEEPING: ReadonlySet<string> = new Set(["devices.touch", "notifications.mark_seen", "state.set", "state.layout.set", "threads.mark_read"]);

export const isOwnAction = (cap: string): boolean => !HOUSEKEEPING.has(cap) && !changesNothing(cap) && !isChatAction(cap) && !isTyping(cap);

// A report that changes nothing anyone sees: the chat saying it is on screen (on opening, then every minute). Counted as the person's action it read every list again each time.
const UNSEEN: ReadonlySet<string> = new Set(["sites.chat_viewing"]);
export const changesNothing = (cap: string): boolean => UNSEEN.has(cap);

// Keys sent to a terminal change what that terminal shows and nothing round the edges: every line typed asked for people, groups, agents and connections again (25 Dec: 169 questions for 12 lines).
const TYPING: ReadonlySet<string> = new Set(["terminal.input", "terminal.interrupt", "terminal.resize"]);
export const isTyping = (cap: string): boolean => TYPING.has(cap);

// Opening a chat and sending a message are the person's own actions, but nothing on Home waits for them. So the lists are not re-read at once, nor by the ticks that follow,
// until their quiet time is up: the chat opens without the whole of Home being asked again (25 Dec: 136 questions for one typed word).
const CHAT_ACTIONS: ReadonlySet<string> = new Set(["chat.post", "chat.start", "chat.to_assistant", "threads.main"]);
const HELD: ReadonlySet<string> = new Set(LISTS);

export const isChatAction = (cap: string): boolean => CHAT_ACTIONS.has(cap);

/** `begin` is told of every change the app sends, before it goes: the tick it causes can arrive ahead of its answer. `left` is how long a list still has to wait. */
export function createChatHold(now: () => number = Date.now): { begin(cap: string): void; left(cap: string): number } {
  let until = 0;
  return {
    begin: (cap) => {
      if (isChatAction(cap)) until = now() + LIST_QUIET_MS;
    },
    left: (cap) => (HELD.has(cap) ? Math.max(0, until - now()) : 0),
  };
}
