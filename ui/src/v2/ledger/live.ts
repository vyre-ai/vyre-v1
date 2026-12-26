// The ledger on the product's own capabilities: runs.activity.list for the tasks, runs.tree.get and runs.events.list for the steps inside one.
// Names with no capability behind them (the quick find, a change to a skill) are left out of the maps, so they answer "not available yet"; GAPS.md lists them.
// The server keeps how a task ended, not whether a single step worked, so no call is counted and no step is given a verdict.
import { whoName } from "../../../../lib/who.ts";
import type { CapMap } from "../../../../generated/types.ts";
import type { LiveCall, LiveMaps } from "../provider/types.ts";
import type { CallRow, LedgerPage, Step, TaskRow, TaskState, TaskView, Who } from "./queries.ts";

type Act = CapMap["runs.activity.list"]["out"]["rows"][number];
type Node = CapMap["runs.tree.get"]["out"]["nodes"][number];
type Event = CapMap["runs.events.list"]["out"]["events"][number];

/** The most the server gives at once */
const MOST = 200;
const PAGE = 500;
/** A task with more events than this is cut, and the page says so. */
const PAGES = 20;

const STATE: Record<Act["status"], TaskState> = { queued: "waiting", running: "going", waiting: "waiting", paused: "paused", succeeded: "done", failed: "failed", stopped: "stopped" };
const KIND: Partial<Record<Act["kind"], string>> = { turn: "A reply in a chat", routine: "An automation", subagent: "Work by a helper", helper: "Work by a helper", crew: "Work by a helper", handoff: "Work handed on", ask: "A question to an agent", terminal: "Work in a terminal" };
const called = (name: string | undefined, kind: Act["kind"]): string => name || KIND[kind] || "A piece of work";

const whoOf = (w: { whoKind: string; whoId?: string | undefined; whoName?: string | undefined }): Who => {
  const agent = w.whoKind === "agent";
  return { id: w.whoId ?? w.whoKind, name: w.whoId ? whoName(w.whoId, w.whoName) : (w.whoName ?? (agent ? "An agent" : w.whoKind === "person" ? "A person" : "Vyre")), ...(agent && w.whoId ? {} : { noPage: true }), ...(agent ? {} : { kind: w.whoKind === "person" ? "person" as const : "vyre" as const }) };
};

/** The titles of the chats the work was done in. Without them a task still has a plain name, so a failed read costs nothing but that. */
async function titles(rows: { name?: string | undefined; threadId?: string | undefined }[], call: LiveCall | undefined): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  if (!call || !rows.some((r) => !r.name && r.threadId)) return found;
  const got = (await call("threads.list", { mine: true, order: "latest", limit: PAGE }).catch(() => ({ threads: [] }))) as CapMap["threads.list"]["out"];
  for (const t of got.threads) if (t.title) found.set(t.threadId, t.title);
  return found;
}

export async function pageOut(answer: unknown, _input: unknown, _also: unknown, call?: LiveCall): Promise<LedgerPage> {
  const { rows } = answer as CapMap["runs.activity.list"]["out"];
  const chat = await titles(rows, call);
  const tasks: TaskRow[] = rows.map((a) => ({ id: a.runId, title: called(a.name ?? chat.get(a.threadId ?? ""), a.kind), who: whoOf(a), goal: "", state: STATE[a.status], at: a.startedAt }));
  return { tasks, checks: [], changes: [], ...(rows.length >= MOST ? { most: MOST } : {}) };
}

async function eventsOf(runId: string, call: LiveCall): Promise<{ events: Event[]; cut: boolean }> {
  const events: Event[] = [];
  for (let i = 0; i < PAGES; i++) {
    const got = (await call("runs.events.list", { runId, since: events.at(-1)?.seq ?? 0, limit: PAGE })) as CapMap["runs.events.list"]["out"];
    events.push(...got.events);
    if (got.events.length < PAGE) return { events, cut: false };
  }
  return { events, cut: true };
}

/** The steps of one worker, in order. The same step again right after itself is told once, with how often. */
function rowsOf(events: Event[], runId: string): { rows: CallRow[]; steps: number } {
  const rows: CallRow[] = [];
  let steps = 0, same = 0;
  for (const e of events) {
    const text = e.type === "step" && e.runId === runId ? (e.payload as { text?: unknown }).text : undefined;
    if (typeof text !== "string" || !text) continue;
    steps++;
    const last = rows.at(-1);
    if (last?.what === text) last.result = `${++same} times`;
    else {
      same = 1;
      rows.push({ t: "call", what: text, result: "", app: "", at: e.at });
    }
  }
  return { rows, steps };
}

const ENDED: Partial<Record<TaskState, string>> = { done: "Done.", failed: "Failed.", stopped: "Stopped." };
const STANDS: Partial<Record<TaskState, string>> = { going: "Still going.", waiting: "Waiting.", paused: "Paused." };

export async function taskOut(answer: unknown, input: unknown, _also: unknown, call?: LiveCall): Promise<TaskView | null> {
  const { nodes } = answer as CapMap["runs.tree.get"]["out"];
  const top: Node | undefined = nodes.find((n) => !n.parentRun) ?? nodes[0];
  if (!top || !call) return null;
  const [{ events, cut }, chat] = await Promise.all([eventsOf((input as { id: string }).id, call), titles([top], call)]);
  const state = STATE[top.status];
  const all = [top, ...nodes.filter((n) => n !== top).sort((a, b) => a.startedAt - b.startedAt)];
  const steps: Step[] = all.map((n) => {
    const who = whoOf(n), { rows, steps: count } = rowsOf(events, n.id);
    return { title: all.length === 1 ? "" : n === top ? who.name : called(n.name, n.kind), who, rows, count };
  });
  return {
    id: top.id, title: called(top.name ?? chat.get(top.threadId ?? ""), top.kind), who: whoOf(top), at: top.startedAt, goal: null,
    heading: ENDED[state] ? "How it turned out" : "Where it stands",
    outcome: [ENDED[state] ?? STANDS[state], state === "failed" ? top.reason : undefined].filter(Boolean).join(" "),
    ...(cut ? { cut } : {}),
    past: null, steps, acts: {}, later: [], last: "",
  };
}

export const maps: LiveMaps = {
  get: {
    "ledger.page": { cap: "runs.activity.list", input: () => ({ scope: "mine", finished: true, limit: MOST }), out: pageOut },
    "ledger.task": { cap: "runs.tree.get", input: (i) => ({ runId: (i as { id: string }).id }), out: taskOut },
  },
};
