// What a call changes when it finds the thing by itself: a page by its title, records by the columns the rows are matched on. The check on closed words has to know who reads that very thing, and the input holds no id of it.
import { pageWritten } from "../../../lib/page-files.ts";

type Obj = Record<string, unknown>;
type Call = (cap: string, input: unknown) => Promise<unknown>;

const rec = (v: unknown): Obj => (v !== null && typeof v === "object" ? (v as Obj) : {});
const list = (v: unknown): unknown[] => {
  if (!Array.isArray(v)) throw new Error("a list was expected");
  return v;
};
/** One look for each row: a longer list is not looked up, and counts as a place a guest reads. */
const MAX_ROWS = 200;

/** The saved records these rows change. Rows that match nothing become new records. */
async function matched(call: Call, i: Obj): Promise<string[]> {
  if (i.createOnly === true || i.skipExisting === true) return [];
  const match = list(i.match).map(String);
  const rows = list(i.rows).map(rec);
  if (rows.length > MAX_ROWS) throw new Error("too many rows to look up");
  const found = new Set<string>();
  for (const row of rows) {
    const filter = { and: match.map((field) => ({ field, op: "eq", value: row[field] })) };
    for (const r of list(rec(await call("records.query", { type: i.type, filter, limit: 100 })).rows)) {
      const id = rec(r).id;
      if (typeof id !== "string") throw new Error("the record has no id");
      found.add(id);
    }
  }
  return [...found];
}

/** What to look at to know where the words of this call land: its input, and what it finds by itself. Null: that cannot be told, so it counts as a place a guest reads. */
export async function landsOn(db: Parameters<typeof pageWritten>[0], call: Call, cap: string, input: unknown, owners: readonly string[]): Promise<readonly unknown[] | null> {
  // publishing writes to the page only: a file or folder it is made from is where the words come from
  if (cap === "sites.artifact_publish") return pageWritten(db, input, owners);
  if (cap !== "records.bulk_upsert") return [input];
  try {
    return [input, ...(await matched(call, rec(input)))];
  } catch {
    return null; // standard-ok: not known counts as a place a guest reads
  }
}

/** Who is asked for the readers of a post that is not in a chat: a check-in is read by the goal's people, anything else here by the Forum's. */
export const readersHook = (cap: string): "goals.readers" | "forum.readers" => (cap === "goals.report" ? "goals.readers" : "forum.readers");

type Db = Parameters<typeof pageWritten>[0];
const there = (ids: readonly unknown[]): string[] => ids.filter((x) => x !== null && x !== undefined).map(String);
/** A goal's row and its people. A helper agent shows the goal only to somebody who may see it themselves, so it is not one of them. */
function goalRow(db: Db, goalId: string): { row: Obj; people: string[] } | undefined {
  const row = db.all("SELECT owner, helpers, project_id, thread_id, folder_id, root_task_id FROM goals_goal WHERE id = ?", goalId)[0] as Obj | undefined;
  return row && { row, people: there([row.owner, ...list(JSON.parse(String(row.helpers))).map(rec).filter((h) => h.kind !== "agent").map((h) => h.id)]) };
}

/** What a goal hangs on and its people: whoever may open one of them, or is one of them, may open the goal. Undefined: no such goal, or it can not be read. */
export function goalHeld(db: Db, goalId: string): readonly string[] | undefined {
  try {
    const g = goalRow(db, goalId);
    return g && [...g.people, ...there([g.row.project_id, g.row.thread_id, g.row.folder_id, g.row.root_task_id])];
  } catch {
    return undefined; // standard-ok: not known counts as a place a guest reads
  }
}

/** The project and the chat a goal hangs on. Neither: it hangs on nothing yet, or it can not be read. */
export function goalAt(db: Db, goalId: string): { projectId?: string; threadId?: string } {
  try {
    const row = goalRow(db, goalId)?.row;
    const [projectId, threadId] = [there([row?.project_id])[0], there([row?.thread_id])[0]];
    return { ...(projectId !== undefined && { projectId }), ...(threadId !== undefined && { threadId }) };
  } catch {
    return {}; // standard-ok: not known counts as closed to everybody else
  }
}

/** What the server knows of who may open what. Each may throw while access is being read again. */
export interface WhoOpens {
  everyone(): readonly string[];
  opens(person: string, r: { type: string; id: string }): boolean;
  /** an admin of the company: opens a goal with no project once its owner can no longer act */
  admin(person: string): boolean;
}
/** Everybody who may open this goal now (canSee, modules/goals/projections.ts), by their id. Somebody who may not, but opens its chat, task or folder, where its title shows, stands there as `<that place>:<their id>`: becoming one of its people shows them more. Null: not known. */
export function goalOpeners(db: Db, goalId: string, who: WhoOpens): readonly string[] | null {
  try {
    const g = goalRow(db, goalId);
    if (!g) return null;
    const { row, people } = g;
    const project = there([row.project_id]).map((id) => ({ type: "project", id }));
    const beside = [["thread", row.thread_id], ["task", row.root_task_id], ["folder", row.folder_id]].flatMap(([type, id]) => there([id]).map((x) => ({ type: String(type), id: x })));
    const all = who.everyone();
    const left = project.length === 0 && !all.includes(String(row.owner));
    return all.flatMap((p) =>
      people.includes(p) || project.some((r) => who.opens(p, r)) || (left && who.admin(p)) ? [p] : beside.filter((r) => who.opens(p, r)).map((r) => `${r.id}:${p}`),
    );
  } catch {
    return null; // standard-ok: not known counts as somebody new
  }
}
