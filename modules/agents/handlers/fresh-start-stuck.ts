// A fresh start that does not get on (Forum #kqz0bpb4): the owner of the Space is told once, in one task, and the task closes itself when the job finishes after all.
// DECISION: it looks at whether anything moves, not at errors, so every way to be stuck counts (a store that fails, a hold, a step that answers and does nothing). The time a server was off does not count.
import { meta, setMeta } from "../projections.ts";
import type { AgentsCtx } from "../projections.ts";
import { FRESH_STUCK } from "../../../lib/agent-home.ts";
import { visibleText } from "../../../lib/visible-text.ts";
import { itemOnce, openItem } from "../../../lib/item-once.ts";
import { failedOf } from "./erase.ts";

type Row = Record<string, unknown>;
interface Seen {
  at: number;
  mark: string;
  waited: number;
  last: number;
  /** who is told: saved on every pass, so before the task is made */
  to: string;
  taskId?: string;
}

const KEY = "fresh-start-seen";
/** The third try of a step that fails comes after about 5 minutes, so what a restart or a short trouble explains is over by then. */
const STUCK_MS = 10 * 60_000;
/** The most one pass can add to the wait: a longer gap means the server was off. */
const GAP_MS = 60_000;

const STEP_SAYS: Readonly<Record<string, string>> = {
  stop: "It can not stop the agents or read the chats from before.",
  chats: "It can not finish deleting the chats from before.",
  memory: "It can not finish clearing the memory from before.",
  agents: "It can not finish deleting the agents from before.",
  log: "The agents and chats are gone. It can not finish clearing them from search and from the log.",
};

/** What stands in the way, in plain words. What a module said about it is in the server log, not here. */
function why(ctx: AgentsCtx, step: string): string {
  const stuck = (ctx.db.all("SELECT agentId, name FROM agents_erase WHERE state = 'erasing' AND tries > 0 ORDER BY tries DESC, agentId") as Row[])
    .map((r) => ({ name: visibleText(String(r["name"]), 80), what: failedOf(ctx, String(r["agentId"])).failed }));
  const first = stuck[0];
  if (step !== "agents" || !first) return STEP_SAYS[step] ?? STEP_SAYS["agents"]!;
  const more = stuck.length > 1 ? ` The same goes for ${stuck.length - 1} more.` : "";
  return `It can not finish deleting ${first.name}: ${first.what}.${more}`;
}

/** What the task is about. The door knows it by its first letters and lets nobody but the person it is for see it (host/src/gateway/resources.ts). */
const askOf = (at: number): string => `${FRESH_STUCK}${at}`;

const read = (ctx: AgentsCtx): Seen | undefined => {
  const v = meta(ctx.db, KEY);
  return v === undefined ? undefined : (JSON.parse(v) as Seen);
};

/** After every pass: `left` is what the step itself says is still to do. */
export async function watchFreshStart(ctx: AgentsCtx, at: number, by: string, step: string, left: number): Promise<void> {
  const count = (sql: string, ...p: unknown[]): number => Number((ctx.db.all(sql, ...p) as Row[])[0]?.["n"] ?? 0);
  const agents = count("SELECT COUNT(*) AS n FROM agents_agent WHERE createdAt <= ?", at);
  const cleared = count("SELECT COALESCE(SUM(LENGTH(doneJson)), 0) AS n FROM agents_erase WHERE state = 'erasing'");
  const mark = `${step} ${left} ${agents} ${cleared}`;
  const now = ctx.now();
  let was = read(ctx);
  const to = ctx.left?.spaceOwner() ?? was?.to ?? by;
  // one from another fresh start, or for somebody who no longer owns the Space, is closed before it is forgotten
  if (was && (was.at !== at || was.to !== to)) {
    await closeTask(ctx, was);
    was = was.at === at ? { at, to, mark: was.mark, waited: was.waited, last: was.last } : undefined;
  }
  const seen: Seen = {
    ...was,
    at,
    to,
    mark,
    waited: was?.mark === mark ? was.waited + Math.min(now - was.last, GAP_MS) : 0,
    last: now,
  };
  setMeta(ctx.db, KEY, JSON.stringify(seen));
  if (seen.taskId !== undefined || seen.waited < STUCK_MS) return;
  const taskId = await itemOnce(ctx, to, askOf(at), `fresh-start-stuck:${at}:${to}`, {
    kind: "work",
    title: "Starting fresh is stuck",
    summary: [
      why(ctx, step),
      "It keeps trying by itself, and this closes when it is done. The backup from before is kept.",
      "Still here tomorrow? Ask whoever looks after your server.",
    ].join("\n"),
    due: now,
  }, []);
  setMeta(ctx.db, KEY, JSON.stringify({ ...seen, taskId }));
}

/** No fresh start is running: a task that said one was stuck is finished. */
export async function unstuck(ctx: AgentsCtx): Promise<void> {
  const seen = read(ctx);
  if (!seen) return;
  await closeTask(ctx, seen);
  ctx.db.run("DELETE FROM agents_meta WHERE key = ?", KEY);
}

/** The server can stop after the task was made and before its number was saved: then it is found by what it is about. */
async function closeTask(ctx: AgentsCtx, seen: Seen): Promise<void> {
  const taskId = seen.taskId ?? (await openItem(ctx, seen.to, askOf(seen.at)));
  if (taskId === undefined) return;
  const got = (await ctx.call?.("tasks.get", { taskId })) as { task?: { state?: string } } | undefined;
  const state = got?.task?.state;
  if (state !== undefined && state !== "done" && state !== "canceled") await ctx.call?.("tasks.transition", { taskId, to: "done" });
}
