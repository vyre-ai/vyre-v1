// An agent that opens a task to somebody gives them all its words, also what it wrote there from something they may not open. The same goes for the project, record or chat the task is in. Putting words on a task
// is asked about by the tasks module itself; sharing goes through access, which knows nothing of the words. So the door asks the tasks module first (invoke.ts), and then the person the agent works for.
// A person who shares something is never stopped: they know what they show.
type Row = Record<string, unknown>;
const isRow = (v: unknown): v is Row => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown): v is string => typeof v === "string" && v !== "";

export interface TaskShared {
  /** what is opened: a task, or a place that can hold tasks */
  type: string;
  id: string;
  /** who gets it; null when this call does not say it in a way we know, and then it counts as everybody */
  to: { kind: string; id: string }[] | null;
}
/** open: they may read all of it. ask: the person the agent works for can say yes. shut: not even that person may open all of it. */
export type WordsVerdict = "open" | "ask" | "shut";

/** A task whose words go along when a place is opened. `title`: null when the person who is asked may not open the task. `from`: what its words were made from. */
export interface TaskAlong {
  id: string;
  title: string | null;
  from: string[];
}

/** Asking for access, a label and taking access away open nothing. */
const OPENS_NOTHING: ReadonlySet<string> = new Set(["access.unshare", "access.request", "access.propose_change", "access.labels.set"]);
const person = (id: string): { kind: string; id: string } => ({ kind: id.startsWith("agt_") ? "agent" : "person", id });

/** The task or the place this call opens to somebody; null when it opens none. */
export function taskShared(cap: string, input: unknown): TaskShared | null {
  if (!isRow(input)) return null;
  if (cap === "projects.members.set" && text(input["projectId"])) return { type: "project", id: input["projectId"], to: text(input["principal"]) ? [person(input["principal"])] : null };
  if (cap === "projects.share_out" && text(input["projectId"])) return { type: "project", id: input["projectId"], to: null };
  if (cap === "threads.members.add" && text(input["threadId"])) return { type: "thread", id: input["threadId"], to: text(input["personId"]) ? [person(input["personId"])] : null };
  if (cap === "threads.invite_guest" && text(input["threadId"])) return { type: "thread", id: input["threadId"], to: null };
  if (cap === "channels.members.add" && text(input["channelId"])) {
    const all = input["personIds"];
    return { type: "channel", id: input["channelId"], to: Array.isArray(all) && all.length > 0 && all.every(text) ? all.map(person) : null };
  }
  if (!cap.startsWith("access.") || OPENS_NOTHING.has(cap) || !isRow(input["resource"])) return null;
  const { type, id } = input["resource"];
  if (!text(type) || !text(id)) return null;
  // only the people added by name: that closes it
  if (cap === "access.audience_set" && input["audience"] === "added") return null;
  const to = input["subject"];
  if (isRow(to) && text(to["kind"]) && text(to["id"])) return { type, id, to: [{ kind: to["kind"], id: to["id"] }] };
  const one = input["person"] ?? input["personId"];
  return { type, id, to: text(one) ? [person(one)] : null };
}

/** Actions that put no words on a task and give it to nobody: reading, taking, putting away, taking something off it. A new action is asked about until it is named here. */
export const NO_WORDS: ReadonlySet<string> = new Set([
  "tasks.by_key", "tasks.changes", "tasks.clock", "tasks.count_needs_you", "tasks.digest", "tasks.get", "tasks.history", "tasks.index", "tasks.list", "tasks.my_work", "tasks.needs_you", "tasks.rev",
  "tasks.still_needed",
  "tasks.agent_on_it", "tasks.delete", "tasks.release", "tasks.restore", "tasks.snooze", "tasks.still_answer", "tasks.take", "tasks.unarchive",
  "tasks.dependencies.add", "tasks.dependencies.remove", "tasks.followers.remove", "tasks.links.remove", "tasks.working_notes.delete",
]);
/** A change to a task that waits for a yes runs as the person who says it, so the tasks module never looks at the words itself. It is asked about here, before the question is made; a move may open the task to anybody. */
export function heldChange(cap: string, input: unknown): TaskShared | null {
  return cap.startsWith("tasks.") && !NO_WORDS.has(cap) && isRow(input) && text(input["taskId"]) ? { type: "task", id: input["taskId"], to: null } : null;
}
