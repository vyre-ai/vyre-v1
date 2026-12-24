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

export const isOwnAction = (cap: string): boolean => !HOUSEKEEPING.has(cap);
