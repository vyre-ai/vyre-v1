// Does this call open a private task to somebody? A task is private while it lives under a private agent or in the chat it was made in. Three things take it out: naming a project or record for it, putting it under
// another task, and doing either to a task above it. So this does not read the call by its words: it asks taskHome, which also does the move, where every task would live afterwards.
import type { ResourceRow } from "../../../kernel/src/authorize/index.ts";
import { taskHome } from "./task-home.ts";
import type { TaskPlaces } from "./task-home.ts";

export interface OpensDeps {
  places: TaskPlaces;
  find(id: string): ResourceRow | undefined;
  /** every active person of the Space */
  people(): Iterable<string>;
  /** may this person open it now? */
  sees(person: string, at: ResourceRow): boolean;
}

const text = (v: unknown): v is string => typeof v === "string" && v !== "";
const rec = (v: unknown): Record<string, unknown> => (v !== null && typeof v === "object" ? (v as Record<string, unknown>) : {});

/** Every record a call names for a task: the link, and the field that names the project (modules/tasks/handlers/state.ts treats them the same). */
export function recordsNamed(input: unknown): string[] {
  const i = rec(input);
  return [...new Set([i["recordId"], rec(i["fields"])["project"]].filter(text))];
}
export const taskAbove = (input: unknown): string | undefined => {
  const p = rec(input)["parentTaskId"];
  return text(p) ? p : undefined;
};

/**
 * Would this hand-over (tasks.assign of who has it, or tasks.delegate) let somebody read a task that is for its own people (task-alone.ts) who can not read it now? A shared agent opens it to everybody who may use
 * that agent. A group or role is asked about each time.
 */
function handsOver(d: OpensDeps, taskId: string, input: Record<string, unknown>): boolean {
  const to = rec(input["to"]);
  const id = to["id"];
  if ((input["slot"] !== undefined && input["slot"] !== "assigned") || !text(id)) return false;
  const task = d.find(taskId);
  let top = task;
  for (let n = 0; top?.parent_id && d.find(top.parent_id)?.type === "task" && n < 64; n++) top = d.find(top.parent_id);
  if (task === undefined || top === undefined || top.parent_id !== null || top.own_people !== true) return false;
  if (to["kind"] === "person") return !d.sees(id, task);
  if (to["kind"] !== "agent") return true;
  const agent = d.find(id);
  if (agent === undefined) return true;
  for (const person of d.people()) if (d.sees(person, agent) && !d.sees(person, task)) return true;
  return false;
}

/** The tasks this call would open to somebody: the one it names, and those under it. */
export function opensPrivate(d: OpensDeps, input: unknown): string[] {
  const taskId = rec(input)["taskId"];
  if (!text(taskId)) return [];
  const above = taskAbove(input);
  const records = recordsNamed(input);
  if (records.length === 0 && above === undefined) return handsOver(d, taskId, rec(input)) ? [taskId] : [];
  const tasks = new Set([taskId]);
  for (const id of tasks) for (const child of d.places.childrenOf(id)) tasks.add(child);
  // a set of its own for each record named: two different ones are judged each, never one instead of the other
  const opened = (records.length > 0 ? records : [null]).flatMap((record) => {
    const after: TaskPlaces = {
      ...d.places,
      recordOf: (id) => (id === taskId && record !== null ? record : d.places.recordOf(id)),
      parentOf: (id) => (id === taskId && above !== undefined ? above : d.places.parentOf(id)),
    };
    return [...tasks].filter((id) => {
      const task = d.find(id);
      if (task === undefined) return false;
      // an item about somebody's own routine is theirs alone, and lives nowhere until it is filed
      if (task.parent_id === null) return d.find(taskHome(after, d.find, id) ?? "") !== undefined;
      const from = d.find(task.parent_id);
      if (from === undefined) return false;
      const closed = from.type === "agent" && !d.places.openAgent(from.id);
      if (!closed && from.type !== "thread") return false;
      const home = d.find(taskHome(after, d.find, id) ?? "");
      if (home === undefined || home.id === from.id) return false;
      if (closed) return true;
      for (const person of d.people()) if (d.sees(person, home) && !d.sees(person, task)) return true;
      return false;
    });
  });
  return [...new Set(opened)];
}
