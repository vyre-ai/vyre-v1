// What a project board is told, read with the rights of the person looking: only reads they can already make, copied field by field, so no id and nothing extra reaches a drawing.
// The board beside the posts and the plain plan both read "board.facts", so they always say the same. A part this person may not read is left out; no right to the project is null.
import { whoName } from "../../../../lib/who.ts";
import { asOf, piecesOf, snapOf, type GoalsGet } from "../goal/live.ts";
import type { LiveCall, LiveClient, LiveMaps } from "../provider/types.ts";

export interface BoardFacts {
  project: string;
  goal: { title: string; line: string; got: number; of: number; unit: string; endsOn: string; state: string } | null;
  /** who is at work right now */
  working: { who: string; on: string; line: string }[];
  /** what waits for a person */
  waiting: { what: string; who?: string; on?: string }[];
  threads: { name: string; state: "working" | "waiting" | "quiet" | "done"; line: string }[];
  tasks: { title: string; state: string; who: string }[];
  posts: { who: string; text: string; at: number; replies: number }[];
  /** dollars; only for somebody the product shows the project\x27s money */
  money?: { thisMonth: number; budget?: number; spentOfBudget?: number };
}

const obj = (x: unknown): Record<string, unknown> => (x && typeof x === "object" ? (x as Record<string, unknown>) : {});
const str = (x: unknown): string => (typeof x === "string" ? x : "");
const list = (x: unknown): Record<string, unknown>[] => (Array.isArray(x) ? x.map(obj) : []);
const cut = (x: unknown): string => str(x).slice(0, 600);

const refused = (e: unknown): boolean => {
  const code = str(obj(e)["code"]);
  return code.startsWith("permission.") || code.endsWith("not_found");
};
/** A read this person is refused is "not there". Any other failure fails the whole read, so the board keeps its last facts and never shows half. */
const may = async (call: LiveCall, cap: string, input: unknown): Promise<unknown> => {
  try {
    return await call(cap, input);
  } catch (e) {
    if (refused(e)) return null;
    throw e;
  }
};

const over = (status: unknown): boolean => status === "done" || status === "missed" || status === "stopped";
/** The goal the project is on: an open one before a finished one, then the last one touched. */
const current = (goals: Record<string, unknown>[]): string =>
  str([...goals].sort((a, b) => Number(over(a["status"])) - Number(over(b["status"])) || Number(b["updatedAt"]) - Number(a["updatedAt"]))[0]?.["id"]);

async function read(goals: unknown, input: unknown, call: LiveCall, client?: LiveClient): Promise<BoardFacts | null> {
  const projectId = str(obj(input)["projectId"]);
  const got = await may(call, "projects.get", { projectId });
  if (!got) return null;
  const goalId = current(list(obj(goals)["goals"]));
  const [goalAnswer, threadsAnswer, feed, agents, spend] = await Promise.all([
    goalId ? may(call, "goals.get", { goalId }) : null,
    may(call, "threads.list_with_state", { projectId, state: "all", tzOffsetMin: Number(obj(input)["tzOffsetMin"]) || 0, limit: 60 }),
    may(call, "forum.feed", { projectId, limit: 8 }),
    may(call, "agents.list", { teammates: "include", limit: 500 }),
    may(call, "engine.spend.by_project", { projectId }),
  ]);
  const names = new Map<string, string>([
    ...list(client?.session?.read("principals")).map((p) => [str(p["id"]), str(p["name"])] as const),
    ...list(obj(agents)["agents"]).map((a) => [str(a["agentId"]), str(a["name"])] as const),
  ]);
  const name = (id: unknown): string => whoName(str(id), names.get(str(id)));
  const g = goalAnswer as GoalsGet | null;
  const snap = g ? snapOf(g, asOf(g), name, []) : null;
  const threads = list(obj(threadsAnswer)["threads"]).map((t) => {
    const state = t["closedAt"] !== undefined ? "done" : t["lineKind"] === "asked" ? "waiting" : t["working"] ? "working" : "quiet";
    const agent = list(t["agents"]).find((a) => a["mode"] === "lead") ?? list(t["agents"])[0];
    return { name: cut(t["title"]) || "Chat", state: state as BoardFacts["threads"][number]["state"], line: cut(t["line"]), who: agent ? name(agent["agentId"]) : "" };
  });
  const money = spend
    ? {
        thisMonth: Number(obj(spend)["totalMicros"]) / 1e6,
        ...(g?.goal.budget.spendMicros ? { budget: g.goal.budget.spendMicros / 1e6, spentOfBudget: g.goal.spentMicros / 1e6 } : {}),
      }
    : undefined;
  return {
    project: cut(obj(obj(got)["project"])["title"]),
    goal: g && snap ? { title: cut(g.goal.title), line: cut(snap.objectives.map((o) => o.bold + o.rest).join(" ")), got: snap.got, of: snap.n, unit: snap.unit, endsOn: snap.endsOn, state: snap.pause?.paused ? "paused" : g.goal.status } : null,
    working: threads.filter((t) => t.state === "working").map((t) => ({ who: t.who || "Someone", on: t.name, line: t.line })),
    waiting: [
      ...(g?.waiting ?? []).map((w) => ({ what: cut(w.title), ...(w.assigned ? { who: name(w.assigned.id) } : {}) })),
      ...threads.filter((t) => t.state === "waiting").map((t) => ({ what: t.line, on: t.name })),
    ],
    threads: threads.map(({ who: _who, ...t }) => t),
    tasks: g ? piecesOf(g, name).map((x) => ({ title: cut(x.title), state: x.status, who: name(x.owner) })) : [],
    posts: list(obj(feed)["posts"]).map((p) => ({ who: name(obj(p["by"])["id"]), text: cut(p["body"]), at: Number(p["createdAt"]), replies: Number(p["replies"]) || 0 })),
    ...(money ? { money } : {}),
  };
}

export const boardMaps: LiveMaps = {
  get: {
    // the first read is a filtered list, which is never refused to somebody in the Space: losing the project then answers null and the old facts go
    "board.facts": {
      cap: "goals.list",
      input: (i) => ({ scope: "project", projectId: str(obj(i)["projectId"]) }),
      out: (goals, input, _also, call, client) => (call ? read(goals, input, call, client) : null),
      gone: null,
    },
  },
};
