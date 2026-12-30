// What a person's own chat with an agent is told about the threads beside it (2.0, one main chat): each open one and the last few finished, by the message of this chat it hangs from and where it stands.
// A thread may hold words from outside, and words handed on here would reach the agent without marking this chat, so even its title stays there: an agent in the thread can
// rewrite it. One line of its own words comes only for a thread no outside word can have reached, which the chat module decides (chat/handlers/thread-said.ts). The agent opens a thread when it needs more, which marks this chat.
// Everything is read as the person who asks. Only a chat that is theirs alone gets it: in a chat others read, the notes would tell them what the threads hold.
import { labelFrame } from "../../lib/helper-result.ts";

type Obj = Record<string, unknown>;
export type NoteRead = <T>(cap: string, input: unknown, as: string) => Promise<T | undefined>;

const WRITTEN = 8;
const FINISHED = 5;
const WORDS = 100;
// only these state lines are made of names and times alone, the others can carry what was said
const PLAIN = new Set(["asked", "quiet", "done"]);
const STATE: Record<string, string> = { running: "Working", waiting: "Waiting", stopped: "Stopped" };

const text = (v: unknown): string => (typeof v === "string" ? v : "");
const short = (s: string): string => {
  const flat = s.replace(/\s+/g, " ").trim();
  return flat.length <= WORDS ? flat : `${flat.slice(0, WORDS - 1)}…`;
};

/** Whether this is a chat between the asker and an agent alone: where the notes, and what a job beside it waits for, belong. */
export function isOwnChat(thread: Obj | undefined, asker: string): boolean {
  if (!thread || text(thread["kind"]) !== "chat") return false;
  if (["parentThreadId", "channelId", "projectId", "recordId", "scopeType"].some((k) => text(thread[k]) !== "")) return false;
  const people = (Array.isArray(thread["members"]) ? (thread["members"] as Obj[]) : []).filter((m) => m["kind"] === "person");
  return people.length === 1 && people[0]!["id"] === asker;
}

/** The notes as one framed block. `list` reads without going into the chat: of what it answers only ids, names, times and fixed words are handed on, and a marked thread merely named must not mark this chat. Null when nothing stands beside this chat. */
export async function threadsNote(list: NoteRead, read: NoteRead, threadId: string, asker: string, agentId?: string): Promise<string | null> {
  // In the one chat with an agent, its threads are what the list beside it shows: also the ones started with New thread, which hang from no message. Any other chat has the ones started from it.
  const ask = (which: Obj, state: "open" | "done", limit: number) =>
    list<{ threads?: Obj[]; total?: number; main?: string }>("threads.list_with_state", { ...which, state, limit, withSaid: true }, asker);
  const first = agentId ? await ask({ agentId }, "open", WRITTEN) : undefined;
  const which = first?.main === threadId ? { agentId } : { parentThreadId: threadId };
  const beside = (state: "open" | "done", limit: number) => ask(which, state, limit);
  const [listed, done] = await Promise.all([beside("open", WRITTEN), beside("done", FINISHED)]);
  const open = (listed?.threads ?? []).slice(0, WRITTEN).filter((t) => text(t["threadId"]) !== "");
  const finished = (done?.threads ?? []).slice(0, FINISHED).filter((t) => text(t["threadId"]) !== "");
  const threads = [...open, ...finished];
  if (threads.length === 0) return null;
  // each message is read by itself and into the chat: the rest of it, as the line that a job is done, is not handed on and must not mark it
  const said = new Map<string, string>();
  for (const id of threads.filter((t) => ["", threadId].includes(text(t["parentThreadId"]))).map((t) => text(t["parentMessageId"])).filter(Boolean)) {
    const got = await read<{ message?: Obj }>("chat.message.get", { threadId, messageId: id }, asker);
    if (got?.message) said.set(id, text(got.message["body"]));
  }
  const lineOf = (t: Obj): string => {
    const kind = text(t["lineKind"]);
    const state = (PLAIN.has(kind) ? text(t["line"]) : STATE[kind]) || "Open";
    const under = short(said.get(text(t["parentMessageId"])) ?? "");
    const words = text(t["said"]);
    const got = !words ? "" : t["closedAt"] === undefined ? ` Last said there: "${words}"` : ` Came out: "${words}"`;
    return `- ${under ? `On "${under}"` : "A thread"} (${text(t["threadId"])}): ${state}.${got}`;
  };
  const lines = open.map(lineOf);
  const more = (listed?.total ?? open.length) - open.length;
  if (more > 0) lines.push(`- ${more} more open thread${more === 1 ? "" : "s"}.`);
  if (finished.length > 0) lines.push("Finished lately:", ...finished.map(lineOf));
  return labelFrame(
    "threads",
    "These are the threads beside this chat: what each hangs from, where it stands and, for some, one line said in it. It is not the whole thread: when you need the exact words, or a thread has no line here, read that thread.",
    lines.join("\n"),
  );
}
