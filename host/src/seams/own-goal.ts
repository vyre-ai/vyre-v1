// An agent writes a goal and then starts it. Starting answers with the whole goal, and a changed goal counts as read (invoke.ts, noteChangedGoal).
// Here is remembered what the goal said when the agent wrote it: when starting shows nothing more than that, the agent read nothing. What is not known, after a restart too, counts as read.
import { stableJson } from "../../../lib/stuck-rule.ts";

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Obj) : {});

/** What starting sets by itself: states, times, counts and ids. Any other field, a new one too, has to be as the agent wrote it. */
const SET_BY_START: ReadonlySet<string> = new Set([
  "status", "threadId", "rootTaskId", "folderId", "nextCheckinAt", "nextCheckinAtLocal", "checkins", "turns", "spentMicros", "updatedAt", "updatedAtLocal",
]);
const COUNTS: ReadonlySet<string> = new Set(["tasksDone", "tasks"]);

/** What a first count of a list in Vyre fills in, or Vyre's own sentence on why it could not count. */
const COUNTED: ReadonlySet<string> = new Set(["value", "start", "readAt", "percent", "error"]);

/** The list in Vyre this goal counts, if that is where its number comes from. */
function ownList(goal: Obj): string | undefined {
  const source = obj(obj(goal["finish"])["source"]);
  return source["kind"] === "records" && typeof source["type"] === "string" ? source["type"] : undefined;
}

/** The goal without what starting sets. A number or an error from anywhere but a list in Vyre stays in: it is news to the agent. */
function said(goal: Obj): string {
  const list = ownList(goal);
  const rest = Object.entries(goal).filter(([k]) => !SET_BY_START.has(k) && k !== "progress");
  const progress = Object.entries(obj(goal["progress"])).filter(([k]) => !COUNTS.has(k) && !(list !== undefined && COUNTED.has(k)));
  return stableJson([Object.fromEntries(rest), Object.fromEntries(progress)]);
}

export interface Writer {
  thread: string;
  agent: string;
  asker: string;
}

/** The goals agents wrote a short while ago, at most `most` of them.
 *  `news`: what the agent read by starting one. Nothing, or the list it counted, as if it had asked for that count itself. Null: it shows more than the agent wrote, or that is not known. */
export function ownGoals(most = 500): { wrote(by: Writer, goal: unknown): void; news(by: Writer, goal: unknown): { type: string; id: string }[] | null } {
  const kept = new Map<string, string>();
  const key = (by: Writer, goal: Obj): string => stableJson([by.thread, by.agent, by.asker, goal["id"]]);
  return {
    wrote(by, goal) {
      if (typeof obj(goal)["id"] !== "string") return;
      kept.set(key(by, obj(goal)), said(obj(goal)));
      for (const oldest of kept.keys()) {
        if (kept.size <= most) break;
        kept.delete(oldest);
      }
    },
    news(by, goal) {
      const now = obj(goal);
      if (typeof now["id"] !== "string" || kept.get(key(by, now)) !== said(now)) return null;
      const list = ownList(now);
      return list !== undefined && obj(now["progress"])["value"] !== undefined ? [{ type: "record_type", id: list }] : [];
    },
  };
}
