// What an agent is handed before it answers was read as the person who asks, and it may repeat it. So what somebody else in the chat may not open is not named to it: it keeps the id. Opening the
// thing itself is then a read like any other, and the check on the answer (answer-audience.ts) decides who gets to see what came of it.
import type { Thing } from "../../lib/answer-closed.ts";

type Obj = Record<string, unknown>;
/** Which of these may somebody who reads the chat not open? */
export type ClosedHere = (threadId: string, asker: string, things: readonly Thing[]) => Promise<readonly Thing[]>;

/** Is this closed to somebody here? Each thing is asked about once a turn. No answer, or none in time, counts as closed. Without a check nothing is, as for the posted answer. */
export function closedFor(check: ClosedHere | undefined, threadId: string, asker: string, ms: number): (type: string, id: string | null) => Promise<boolean> {
  const known = new Map<string, Promise<boolean>>();
  const ask = async (thing: Thing): Promise<boolean> => {
    if (!check) return false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<boolean>((done) => {
      timer = setTimeout(() => done(true), ms);
      timer.unref?.();
    });
    const said = check(threadId, asker, [thing]).then((closed) => closed.length > 0, () => true);
    return Promise.race([said, late]).finally(() => clearTimeout(timer));
  };
  return (type, id) => {
    const key = `${type}:${id ?? ""}`;
    const answer = known.get(key) ?? ask({ type, id });
    known.set(key, answer);
    return answer;
  };
}

/** The job without anything somebody wrote on it: whose turn it is and how it is finished stay. */
export function wordless(t: Obj): Obj {
  const keep = ["id", "kind", "state", "assigned", "reviewer", "approver", "reviewLoops"];
  const actions = Array.isArray(t["actions"]) ? (t["actions"] as Obj[]).map((a) => ({ key: a["key"], note: a["note"] })) : [];
  return { ...Object.fromEntries(keep.filter((k) => t[k] !== undefined).map((k) => [k, t[k]])), actions };
}

export const TASK_CLOSED =
  "Somebody who reads this chat may not open this task, so its title and its words are not shown here. Read it with tasks_get {taskId} before you start. Do not name it or tell what it says in this chat.";
export const goalClosed = (goalId: string): string =>
  `Somebody who reads this chat may not open this goal, so its words are not shown here. Read it with goals_brief {goalId "${goalId}"} before you go on. Do not name it or tell what it says in this chat.`;

/** What a goal is as open as: its project, else the chat it was set in (goals.get, host/src/seams/answer-names.ts). In neither, it is closed. */
export function placeOfGoal(goal: Obj | undefined): Thing {
  for (const [type, id] of [["project", goal?.["projectId"]], ["thread", goal?.["threadId"]]] as const) if (typeof id === "string" && id !== "") return { type, id };
  return { type: "*", id: null };
}
