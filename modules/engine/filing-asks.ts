// "Put it in the Garden project", typed by a person: the task and the project it names, as an ask the Gate knows (lib/filing-asked.ts reads the words). Both are looked up as that person, so a name they may not see matches nothing.
import { filingAsked, filingMeant, filingTarget } from "../../lib/filing-asked.ts";

type Ask = { act: string; target: string };
type Named = { id: string; title: string };
type Call = (cap: string, input: unknown) => Promise<unknown>;
const PAGES = 40;

/** The whole list, or null: when it can not be read to its end, two things could share the name. */
async function whole(call: Call, cap: string, input: object, rows: (page: unknown) => Named[]): Promise<Named[] | null> {
  const all: Named[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < PAGES; page++) {
    const r = await call(cap, { ...input, limit: 500, ...(cursor === undefined ? {} : { cursor }) });
    all.push(...rows(r));
    cursor = (r as { next?: string } | null)?.next;
    if (cursor === undefined) return all;
  }
  return null;
}
const projectsOf = (r: unknown): Named[] => ((r as { projects?: { recordId: string; title: string }[] } | null)?.projects ?? []).map((p) => ({ id: p.recordId, title: p.title }));
const tasksOf = (r: unknown): Named[] => ((r as { tasks?: Named[] } | null)?.tasks ?? []).map((t) => ({ id: t.id, title: t.title }));

/** The task whose own chat this is. A task that only points at this chat does not count: an agent can write that. */
async function taskHere(call: Call, threadId: string): Promise<string | null> {
  const t = ((await call("threads.get", { threadId })) as { thread?: { scopeType?: string; scopeId?: string } } | null)?.thread;
  return t?.scopeType === "task" && typeof t.scopeId === "string" ? t.scopeId : null;
}

/** The asks of a message, with one more when it is the plain request to put one task into one project. */
export async function withFiling(call: Call, threadId: string, body: string, asked: Ask[]): Promise<Ask[]> {
  const readings = filingAsked(body);
  if (readings.length === 0) return asked;
  try {
    const [here, tasks, projects] = await Promise.all([
      taskHere(call, threadId),
      whole(call, "tasks.list", { scope: "all", includeSnoozed: true }, tasksOf),
      whole(call, "projects.list", {}, projectsOf),
    ]);
    const meant = tasks === null || projects === null ? null : filingMeant(readings, { tasks, projects, here });
    return meant === null ? asked : [...asked, { act: "authority", target: filingTarget(meant.taskId, meant.recordId) }];
  } catch {
    // the other asks of the message still count, and the agent asks before it files the task
    return asked;
  }
}
