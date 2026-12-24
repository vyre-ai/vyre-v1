// Reads of what a person set up (who is here, what is connected, the numbers and mailboxes). Work moving does not change them, so a tick that is only work skips them.
// A read that is not listed re-reads on every tick. List one only when no task, chat, run or note can change its answer.
export const CALM_READS: ReadonlySet<string> = new Set([
  "connections.list",
  "access.principals.list",
  "access.groups.list",
  "agents.erased",
  "spaces.switcher",
  "spaces.mine",
  "identity.whoami",
  "mail.mailbox.list",
  "calendar.list_calendars",
  "telephony.number.list",
  "engine.accounts.list",
]);
