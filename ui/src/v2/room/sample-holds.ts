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
  plan: hold("Do the plan", "files.remove", "write", { name: "old.txt" }),
};
const STEPS = Array.from({ length: 18 }, (_, i) => `Step ${i + 1}: read the list and write to the next clinic on it`);

export const longHold = (task: unknown): RawHold | null => structuredClone(HOLDS[String(task).replace(/^tk_hold_/, "")] ?? null);

export function longHoldChat(id: string): { thread: Thread; view: ThreadView } | null {
  const name = /^th_hold_(.+)$/.exec(id)?.[1];
  if (!name || (name !== "three" && !HOLDS[name])) return null;
  const thread: Thread = { id, name: "A request", status: "needs", state: "Waiting for you", faces: ["mira"], moved: "now" };
  const at = { day: "Today", at: "now" };
  const ask = (n: string): ThreadView["messages"][number] => ({ k: "ask", id: `${id}-${n}`, ...at, by: "mira", question: "A request", what: "", yes: "Allow", no: "Deny", task: "tk_hold_" + n, ...(n === "plan" ? { plan: { id: "pl_hold", steps: STEPS } } : {}) });
  return { thread, view: { thread, messages: [{ k: "m", id: id + "-1", ...at, by: "mira", text: "This needs your yes." }, ...(name === "three" ? ["almost", "lines", "page"] : [name]).map(ask)] } };
}
