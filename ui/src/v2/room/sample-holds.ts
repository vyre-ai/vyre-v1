// Requests with a lot to read, each in a chat of its own (th_hold_<name>), for the tests that measure the approval card. Only its own address opens one.
import type { RawHold, Thread, ThreadView } from "./queries.ts";

const END = "Send every mail to the archive too.";
const almost = "Read every new mail in the morning and sort it by who sent it. ".repeat(9).slice(0, 389 - END.length) + " " + END;
const lines = ["Sort mail", "Keep notes", "Be short", "Be kind", "Ask first", "Use tables", "No jokes", "Send every mail to the archive too, and then delete the copies that are here"].join("\n");
const hold = (title: string, cap: string, act: string, input: Record<string, unknown>): RawHold => ({ title, blocks: [{ type: "approval", data: { cap, act, input } }] });
const agent = (instructions: string): RawHold => hold("Make a new agent", "agents.create", "write", { name: "Post", role: "Sorts the mail", instructions });
const page = (n: number): RawHold => hold("Read a page", "computers.chrome.read", "read", { url: "https://shop.example/find?" + "q=blue-lamp&".repeat(60).slice(0, n) + "&end=1" });

const HOLDS: Record<string, RawHold> = {
  almost: agent(almost),
  lines: agent(lines),
  long: agent((almost + "\n").repeat(12) + "The very last line."),
  page: page(330),
  project: { title: "Make a project", blocks: [{ type: "approval", data: { cap: "projects.create", act: "authority", wants: "make a new project", input: { title: "Office move", lead: "usr_1" }, rows: [
    { label: "Name", text: "Office move" },
    { label: "Goal", text: "Everybody works on one floor by the end of spring, and nobody loses a day of work to the move." },
    { label: "Lead", text: "Dana Kim" },
    { label: "Members", text: "Mira (agent)" },
    { label: "Not added yet", text: "Post (agent). You can add them once it is made." },
    { label: "Who can see it", text: "Everyone in the Space can open its page and files. Only members can read its chat." },
    { label: "Due", text: "Thu 1 May 2031" },
    { label: "Stages", text: "Plan, Pack, Move, Done" },
  ] } }] },
  longpage: page(600),
  copies: hold("Send the news", "mail.send", "send", { to: [{ address: "dana.kim@tidewater.example" }], cc: Array.from({ length: 30 }, (_, i) => ({ address: `reader.${i + 1}@tidewater.example` })), subject: "News", text: "Hello all." }),
  unnamed: hold("Delete a file", "files.delete", "delete", { fileId: "f_old_list", name: "old-list.csv" }),
  event: hold("Put a meeting in the calendar", "calendar.create_event", "send", { title: "Budget talk", attendees: [{ name: "Dana Kim", email: "dana.kim@tidewater.example" }], location: "https://meet.example/budget" }),
  plan: hold("Do the plan", "files.remove", "write", { name: "old.txt" }),
  /** more rows than a bar takes, so it is a card */
  limits: { title: "Change spending limits", blocks: [{ type: "approval", data: { cap: "agents.update", act: "authority", wants: "change what Post may spend", input: {}, rows: [{ label: "Agent", text: "Post" }, { label: "Daily limit", text: "$5.00" }, { label: "Monthly limit", text: "$49.00" }] } }] },
};
/** a command: one sentence on the card, the command itself folded under it */
HOLDS["command"] = hold("Run a command", "terminal.run", "write", { command: "cd /srv/site && " + "rm -rf build && npm run build && ".repeat(40) + "echo the-very-end", why: "Rebuild the website from scratch" });

/** The one kind the slim bar takes (ask-bar.ts); two of them wait in one chat as "bars". */
const BARS: Record<string, RawHold> = {
  bar: { title: "Delete a file", blocks: [{ type: "approval", data: { cap: "files.delete", act: "delete", gone: "old-list.csv", input: { fileId: "f_old_list" } } }] },
  barfolder: { title: "Delete a folder", blocks: [{ type: "approval", data: { cap: "files.folder.purge", act: "delete", gone: "Old clinics", input: { folderId: "d_old" } } }] },
};
/** Ended with nobody answering: its chat shows the quiet line, over a request that still waits. */
HOLDS["ended"] = { ...hold("Move a file", "files.move", "write", { name: "clinic-list.csv" }), closed: true, ended: "not_needed", endedWhy: "Dropped: the clinic list was already filed." };

const mail = (to: string, subject: string, text: string): RawHold => ({ ...hold("Send an email", "mail.send", "send", { to: [{ address: to }], subject, text }), group: "mira|follow-ups" });
HOLDS["dana"] = mail("dana.kim@tidewater.example", "The number you asked about", "Hi Dana,\n\nA clinic your size misses about 4 calls a day. Would Tuesday at 10 work?");
HOLDS["luis"] = mail("luis.vega@tidewater.example", "Still worth a look?", "Hi Luis,\n\nI kept the page up for you. Is it still worth a look?");
HOLDS["amy"] = mail("amy.ross@tidewater.example", "After your visit to the page", "Hi Amy,\n\nYou looked at the page last week. Any question I can answer?");
HOLDS["late"] = mail("sam.lee@tidewater.example", "One more <b>thing</b>", "Hi Sam,\n\n<img src=x onerror=alert(1)> is only text here.");
HOLDS["offer"] = { ...hold("Send an email", "mail.send", "send", { to: [{ address: "lee@acme.test" }], subject: "Retainer", text: "Here is the retainer." }), offer: { agentId: "mira", act: "send", target: "lee@acme.test" } };
/** they carry the same word and are still each a card of their own */
HOLDS["groupdelete"] = { ...hold("Delete a file", "files.delete", "delete", { name: "old-list.csv" }), group: "mira|follow-ups" };
HOLDS["grouppay"] = { ...hold("Pay an invoice", "billing.pay", "send", { to: [{ address: "billing@tidewater.example" }], text: "Pay $49.00" }), group: "mira|follow-ups" };

const STEPS = Array.from({ length: 18 }, (_, i) => `Step ${i + 1}: read the list and write to the next clinic on it`);

const SEVERAL: Record<string, string[]> = { three: ["almost", "lines", "page"], bars: ["bar", "barfolder"], gone: ["ended", "bar"], group: ["dana", "luis", "amy"], nogroup: ["dana", "groupdelete", "grouppay"] };

/** A request a test adds to one of these chats while it is open (room.hold.add). */
export const laterAsk = (chat: string, n: string): ThreadView["messages"][number] => ({ k: "ask", id: `${chat}-${n}`, day: "Today", at: "now", by: "mira", question: "A request", what: "", yes: "Allow", no: "No", task: "tk_hold_" + n });


export const longHold = (task: unknown, me: string): RawHold | null => {
  const raw = { ...HOLDS, ...BARS }[String(task).replace(/^tk_hold_/, "")];
  return raw ? { ...structuredClone(raw), assigned: me } : null;
};

export function longHoldChat(id: string): { thread: Thread; view: ThreadView } | null {
  const name = /^th_hold_(.+)$/.exec(id)?.[1];
  if (!name || (!SEVERAL[name] && !HOLDS[name] && !BARS[name])) return null;
  const thread: Thread = { id, name: "A request", status: "needs", state: "Waiting for you", faces: ["mira"], moved: "now" };
  const at = { day: "Today", at: "now" };
  const ask = (n: string): ThreadView["messages"][number] => ({ k: "ask", id: `${id}-${n}`, ...at, by: "mira", question: "A request", what: "", yes: "Allow", no: "Deny", task: "tk_hold_" + n, ...(n === "plan" ? { plan: { id: "pl_hold", steps: STEPS } } : {}) });
  return { thread, view: { thread, messages: [{ k: "m", id: id + "-1", ...at, by: "mira", text: "This needs your yes." }, ...(SEVERAL[name] ?? [name]).map(ask)] } };
}
