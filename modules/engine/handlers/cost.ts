// Real money, tagged (DESIGN-kernel L59, K9): every cost row the engine keeps names the project, the chat and the tool or key it was spent through, next to the turn and the agent it already had.
//   a model key      the turn's row in engine_usage (spend.ts recordUsage), tool "model:<provider>"
//   a plan           the same row, tool "plan:<provider>", and money 0: work done on a subscription adds nothing, whatever the caller said
//   a paid tool      one engine_tool_cost row per charge (a connector declares its price and records it here), tool "<connector>"
// engine.spend.by_project adds one project's real money up by tool, by day and by chat for a period. A row of 0 is never counted or shown.
import { actorOf, boundEngine, ensure, mintId, raise } from "../projections.ts";
import type { EngineCtx } from "../projections.ts";
import { isToolCostCall } from "../../../lib/trust.ts";
import { projectOfChat } from "../../../lib/chat-project.ts";
import type { ChatScope } from "../../../lib/chat-project.ts";
import { isPlan } from "../turn-cost.ts";
import { instantOfWall, partsIn, validZone } from "../../../lib/zones.ts";

type Row = Record<string, unknown>;
const num = (v: unknown): number => Number(v ?? 0);

/** What a turn paid through, for the row: a key is named by its provider, a plan is named as a plan and costs nothing. */
export function toolOf(account: { kind?: string; driver?: string; provider?: string; keyless?: boolean; base?: string } | undefined): string {
  const provider = account?.provider ?? "unknown";
  return isPlan(account) ? `plan:${provider}` : `model:${provider}`;
}

/** The money of a turn: nothing on a plan, whatever it says. */
export const moneyOf = (account: { kind?: string; driver?: string; provider?: string; keyless?: boolean; base?: string } | undefined, micros: number): number => (isPlan(account) ? 0 : micros);

const projects = new Map<string, string>();
/** The project a chat belongs to (lib/chat-project.ts), read as the person the chat runs for, and kept once known. Only a project that was found is kept: a chat can be put under its project without an event (an upgraded main chat), and its money must count there from then on. The chat of a goal or a task is asked each time: the goal can change project without the chat changing. */
export async function projectOfThread(ctx: EngineCtx, threadId: string | null | undefined, asker: string): Promise<string | null> {
  if (!threadId) return null;
  const known = projects.get(threadId);
  if (known !== undefined) return known;
  try {
    const got = (await ctx.call?.("threads.get", { threadId }, asker)) as { thread?: ChatScope } | undefined;
    const p = await projectOfChat(got?.thread ?? {}, {
      goal: async (goalId) => ((await ctx.call?.("goals.get", { goalId }, asker)) as { goal?: { projectId?: unknown } } | undefined)?.goal ?? {},
      task: async (taskId) => ((await ctx.call?.("goals.of_task", { taskId })) as { projectId?: unknown } | undefined) ?? {},
    });
    if (p === null || got?.thread?.scopeType === "goal" || got?.thread?.scopeType === "task") return p;
    if (projects.size > 5000) projects.clear();
    projects.set(threadId, p);
    return p;
  } catch {
    return null; // a chat that cannot be read now is asked again with the next row
  }
}

/** Tests: forget what was learned of which chat is in which project. */
export const forgetProjects = (): void => {
  projects.clear();
  zones.clear();
};
/** A chat changed (thread.updated): what was learned of its project is asked again with the next row. */
export const forgetProject = (threadId: string): void => void projects.delete(threadId);

/** A paid tool charged money (a connector's own price or the provider's bill): one row, in the chat and project it was spent in. The server's own call; a charge of nothing is not recorded. */
export async function recordToolCost(
  ctx: EngineCtx,
  input: { tool: string; costMicros?: number; threadId?: string; turnId?: string; estimated?: boolean; key?: string; unknown?: boolean; personId?: string },
): Promise<{ recorded: boolean }> {
  if (!isToolCostCall(ctx as Parameters<typeof isToolCostCall>[0]))
    raise(ctx, "permission.no_grant", "That is for the server, not for a person.", { reason: "system_call" });
  ensure(ctx.db);
  if (typeof input.tool !== "string" || input.tool.trim() === "") raise(ctx, "validation.bad_input", "Name the tool the money went through.", { field: "tool" });
  // a priced host that answered without a figure: the tool and the chat are kept with no amount, shown as "cost unknown", and it never adds to a total or a limit
  const unknown = input.unknown === true;
  if (unknown && input.costMicros !== undefined && input.costMicros !== 0) raise(ctx, "validation.bad_input", "A cost that is not known has no amount.", { field: "costMicros" });
  const amount = unknown ? 0 : input.costMicros;
  if (amount === undefined || !Number.isInteger(amount) || amount < 0) raise(ctx, "validation.bad_input", "costMicros must be a whole number, zero or more.", { field: "costMicros" });
  if (amount === 0 && !unknown) return { recorded: false };
  const tool = input.tool.trim().slice(0, 80);
  const key = input.key === undefined ? null : input.key;
  if (key !== null && (typeof key !== "string" || key.trim() === "" || key.length > 200)) raise(ctx, "validation.bad_input", "key is the provider's own id for the work, up to 200 characters.", { field: "key" });
  // the same provider id records once: a repeat (a retried send, a webhook delivered twice) adds nothing
  if (key !== null && ctx.db.all("SELECT id FROM engine_tool_cost WHERE tool = ? AND provider_key = ?", tool, key).length > 0) return { recorded: false };
  const turn = input.turnId === undefined ? undefined : boundEngine(ctx).turns().find((t) => t.id === input.turnId);
  const threadId = input.threadId ?? turn?.threadId ?? null;
  // the person the charge was for: the turn's, else the one the server names (a session the sweep closed), else the caller
  const person = turn?.asker ?? input.personId ?? actorOf(ctx);
  const project = await projectOfThread(ctx, threadId, person);
  ctx.db.run(
    "INSERT OR IGNORE INTO engine_tool_cost (id, turn_id, thread_id, project_id, agent_id, person_id, tool, cost_micros, estimated, at, provider_key, unknown_cost) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    mintId("b", ctx.now()),
    turn?.id ?? input.turnId ?? null,
    threadId,
    project,
    turn?.agentId ?? null,
    person,
    tool,
    amount,
    input.estimated === false || unknown ? 0 : 1,
    ctx.now(),
    key,
    unknown ? 1 : 0,
  );
  return { recorded: true };
}

/** A hold that ran out is charged at its ceiling (K9): one cost row on the scope, named by why. A project scope lands on that project; the Space scope on none. */
export function chargeScope(ctx: EngineCtx, input: { scope: "space" | `project:${string}`; micros: number; reason: string; threadId?: string; personId?: string; agentId?: string }): { recorded: boolean; id?: string } {
  ensure(ctx.db);
  if (!Number.isInteger(input.micros) || input.micros < 0) raise(ctx, "validation.bad_input", "micros must be a whole number, zero or more.", { field: "micros" });
  if (input.micros === 0) return { recorded: false };
  const id = mintId("b", ctx.now());
  ctx.db.run(
    "INSERT INTO engine_tool_cost (id, turn_id, thread_id, project_id, agent_id, person_id, tool, cost_micros, estimated, at, provider_key) VALUES (?, NULL, ?, ?, ?, ?, ?, ?, 1, ?, NULL)",
    id,
    input.threadId ?? null,
    input.scope === "space" ? null : input.scope.slice("project:".length),
    input.agentId ?? null,
    input.personId ?? actorOf(ctx),
    input.reason.trim().slice(0, 80) || "hold",
    input.micros,
    ctx.now(),
  );
  return { recorded: true, id };
}

/** What a scope has really spent since a time, keys and paid tools together; a project's spend is also the Space's. For the budget door (K9): `space` or `project:<id>`. */
export function spendUsed(ctx: EngineCtx, scope: "space" | `project:${string}`, since: number): number {
  ensure(ctx.db);
  const project = scope === "space" ? null : scope.slice("project:".length);
  const where = project === null ? "at >= ?1" : "at >= ?1 AND project_id = ?2";
  const args: unknown[] = project === null ? [since] : [since, project];
  const r = ctx.db.all(
    `SELECT COALESCE(SUM(cost_micros), 0) AS total FROM (SELECT cost_micros, at, project_id FROM engine_usage UNION ALL SELECT cost_micros, at, project_id FROM engine_tool_cost) WHERE cost_micros > 0 AND ${where}`,
    ...args,
  )[0] as Row | undefined;
  return num(r?.["total"]);
}

/** The calendar month `at` falls in, on the wall clock of a zone: its first millisecond to its last. A team in Phuket sees the month turn over at midnight there, not at 07:00. */
export function monthIn(at: number, zone: string): { from: number; to: number } {
  const p = partsIn(at, zone);
  return { from: instantOfWall(Date.UTC(p.year, p.month - 1, 1), zone), to: instantOfWall(Date.UTC(p.year, p.month, 1), zone) - 1 };
}

/** The month a time falls in on a zone's wall clock, as a key ("2026-12"): what a raise and an ask card are for. */
export const monthKeyIn = (at: number, zone: string): string => {
  const p = partsIn(at, zone);
  return `${p.year}-${String(p.month).padStart(2, "0")}`;
};

/** The Space's zone, kept ten minutes per Space once it has been read and is set: every caller then sees the same months, whoever asked first. */
const zones = new Map<string, { zone: string; at: number }>();
const ZONE_TTL_MS = 10 * 60_000;
/** Tests: forget the zones that were read. */
export const forgetZones = (): void => zones.clear();
/** The zone as last read, or UTC when it has not been (a sync caller after an async one has refreshed it). */
export const cachedZone = (ctx: Pick<EngineCtx, "space">): string => zones.get(ctx.space)?.zone ?? "UTC";

/** The Space's own time zone (spaces.timezone), else UTC when none is set or it cannot be read. A read that fails is not kept. */
export async function spaceZone(ctx: EngineCtx): Promise<string> {
  const had = zones.get(ctx.space);
  if (had && ctx.now() - had.at < ZONE_TTL_MS) return had.zone;
  try {
    const got = (await ctx.call?.("spaces.get", {})) as { space?: { timezone?: unknown } } | undefined;
    // only a zone that is set is kept: a reader who sees none (or cannot see it) must not fix UTC for everyone, and a change made in Settings clears it at once (the engine.space_zone consumer)
    const zone = got?.space?.timezone;
    if (validZone(zone)) {
      zones.set(ctx.space, { zone, at: ctx.now() });
      return zone;
    }
    return had?.zone ?? "UTC";
  } catch {
    return had?.zone ?? "UTC";
  }
}

/** A project's name as the asker may read it: empty when they cannot read it. */
async function projectName(ctx: EngineCtx, projectId: string): Promise<string> {
  try {
    const got = (await ctx.call?.("projects.get", { projectId }, actorOf(ctx))) as { project?: { title?: unknown } } | undefined;
    return typeof got?.project?.title === "string" ? got.project.title.trim() : "";
  } catch {
    return "";
  }
}

/** The month of `at` (the clock's now when absent) in the Space's time zone: the default period of the spend screens, which say "this month". */
export async function thisMonth(ctx: EngineCtx, at?: number): Promise<{ from: number; to: number }> {
  return monthIn(at ?? ctx.now(), await spaceZone(ctx));
}

/** One project's real money for a period, by tool, by day and by chat. People who may see the project may read it; zero never appears. */
export async function byProject(
  ctx: EngineCtx,
  input: { projectId: string; from?: number; to?: number },
): Promise<{
  projectId: string;
  name: string;
  totalMicros: number;
  byTool: Array<{ tool: string; micros: number }>;
  byDay: Array<{ day: string; micros: number }>;
  byThread: Array<{ threadId: string; title: string; micros: number }>;
  otherMicros: number;
  unknownCount: Array<{ tool: string; count: number }>;
}> {
  ensure(ctx.db);
  if (ctx.authorize({ perm: null, level: "view" }, { type: "project", id: input.projectId }).effect !== "allow")
    raise(ctx, "permission.no_grant", "You cannot see this project's spend.", { reason: "project_not_visible" });
  const month = input.from === undefined || input.to === undefined ? await thisMonth(ctx) : { from: 0, to: 0 };
  const from = input.from ?? month.from;
  const to = input.to ?? month.to;
  const all =
    "SELECT thread_id, tool, at, cost_micros FROM engine_usage WHERE project_id = ?1 AND cost_micros > 0 AND at >= ?2 AND at <= ?3 UNION ALL SELECT thread_id, tool, at, cost_micros FROM engine_tool_cost WHERE project_id = ?1 AND cost_micros > 0 AND at >= ?2 AND at <= ?3";
  const group = (key: string, order: string): Row[] =>
    ctx.db.all(`SELECT ${key} AS k, SUM(cost_micros) AS micros FROM (${all}) GROUP BY k ORDER BY ${order}`, input.projectId, from, to) as Row[];
  const byTool = group("COALESCE(tool, 'unknown')", "micros DESC, k").map((r) => ({ tool: String(r["k"]), micros: num(r["micros"]) }));
  const byDay = group("strftime('%Y-%m-%d', at / 1000, 'unixepoch')", "k DESC").map((r) => ({ day: String(r["k"]), micros: num(r["micros"]) }));
  // each chat is named as the asker may read it; a chat they may not read (or no chat) joins one "other" total with no id and no title, so the sheet never shows a raw id
  const asker = actorOf(ctx);
  const byThread: Array<{ threadId: string; title: string; micros: number }> = [];
  let otherMicros = 0;
  for (const r of group("COALESCE(thread_id, '')", "micros DESC, k")) {
    const threadId = String(r["k"]);
    const micros = num(r["micros"]);
    let title = "";
    if (threadId !== "") {
      try {
        const got = (await ctx.call?.("threads.get", { threadId }, asker)) as { thread?: { title?: unknown } } | undefined;
        title = typeof got?.thread?.title === "string" ? got.thread.title.trim() : "";
      } catch {
        title = ""; // not readable by the asker: counted in the other total
      }
    }
    if (title === "") otherMicros += micros;
    else byThread.push({ threadId, title, micros });
  }
  // tools whose cost was not reported: a count by tool, never money
  const unknownCount = (
    ctx.db.all(
      "SELECT tool, COUNT(*) AS n FROM engine_tool_cost WHERE project_id = ? AND unknown_cost = 1 AND at >= ? AND at <= ? GROUP BY tool ORDER BY n DESC, tool",
      input.projectId,
      from,
      to,
    ) as Row[]
  ).map((r) => ({ tool: String(r["tool"]), count: num(r["n"]) }));
  return { projectId: input.projectId, name: await projectName(ctx, input.projectId), totalMicros: byTool.reduce((n, r) => n + r.micros, 0), byTool, byDay, byThread, otherMicros, unknownCount };
}

/** The turn that started last, by its own start time and not its place in the list: two agents answering at once can finish and be listed in either order. A tie goes to the later in the list. */
export function latestTurn<T extends { startedAt: number }>(turns: readonly T[]): T | undefined {
  let best: T | undefined;
  for (const t of turns) if (best === undefined || t.startedAt >= best.startedAt) best = t;
  return best;
}

/** The latest turn of a chat: who it ran for and which agent, for a call (the budget door's) that only knows the chat. */
export function lastTurnOf(ctx: EngineCtx, threadId: string): { asker: string; agentId: string } | undefined {
  const t = latestTurn(boundEngine(ctx).turns(threadId));
  return t ? { asker: t.asker, agentId: t.agentId } : undefined;
}

/**
 * All the real money the asker may see for a period: one line per project they can see (read as them, zero rows dropped), what no project holds (their own, or everyone's for someone who manages AI spend),
 * and the tools whose cost was not reported. A project they cannot see is in neither the total nor the list. `whole` says the total is everything the Space spent: never so for someone who does not
 * manage AI spend (they are not told whether more exists), and not when a project was left out.
 */
export async function bySpace(
  ctx: EngineCtx,
  input: { from?: number; to?: number },
): Promise<{
  totalMicros: number;
  byProject: Array<{ projectId: string; name: string; micros: number }>;
  noProjectMicros: number;
  unknownCount: Array<{ tool: string; count: number }>;
  whole: boolean;
}> {
  ensure(ctx.db);
  const me = actorOf(ctx);
  const sees = ctx.authorize({ perm: "ai.spend", level: "manage" }, { type: "space", id: ctx.space }).effect === "allow";
  const month = input.from === undefined || input.to === undefined ? await thisMonth(ctx) : { from: 0, to: 0 };
  const from = input.from ?? month.from;
  const to = input.to ?? month.to;
  const all =
    "SELECT project_id, person_id, tool, at, cost_micros, 0 AS unknown_cost FROM engine_usage UNION ALL SELECT project_id, person_id, tool, at, cost_micros, unknown_cost FROM engine_tool_cost";
  const rows = ctx.db.all(
    `SELECT project_id AS p, SUM(cost_micros) AS micros FROM (${all}) WHERE (cost_micros > 0 OR unknown_cost = 1) AND at >= ? AND at <= ? AND project_id IS NOT NULL GROUP BY project_id ORDER BY micros DESC, p`,
    from,
    to,
  ) as Row[];
  const byProject: Array<{ projectId: string; name: string; micros: number }> = [];
  const visible: string[] = [];
  let whole = sees;
  for (const r of rows) {
    const projectId = String(r["p"]);
    const name = ctx.authorize({ perm: null, level: "view" }, { type: "project", id: projectId }).effect === "allow" ? await projectName(ctx, projectId) : "";
    if (name === "") {
      whole = false; // a project they cannot read is not theirs to see
      continue;
    }
    visible.push(projectId);
    if (num(r["micros"]) > 0) byProject.push({ projectId, name, micros: num(r["micros"]) });
  }
  const none = ctx.db.all(
    `SELECT COALESCE(SUM(cost_micros), 0) AS micros FROM (${all}) WHERE cost_micros > 0 AND at >= ? AND at <= ? AND project_id IS NULL${sees ? "" : " AND person_id = ?"}`,
    from,
    to,
    ...(sees ? [] : [me]),
  )[0] as Row | undefined;
  const noProjectMicros = num(none?.["micros"]);
  const marks = visible.map(() => "?").join(", ");
  const unknownCount = (
    ctx.db.all(
      `SELECT tool, COUNT(*) AS n FROM engine_tool_cost WHERE unknown_cost = 1 AND at >= ? AND at <= ? AND (project_id IN (${marks}) OR (project_id IS NULL${sees ? "" : " AND person_id = ?"})) GROUP BY tool ORDER BY n DESC, tool`,
      from,
      to,
      ...visible,
      ...(sees ? [] : [me]),
    ) as Row[]
  ).map((r) => ({ tool: String(r["tool"]), count: num(r["n"]) }));
  return { totalMicros: byProject.reduce((n, r) => n + r.micros, 0) + noProjectMicros, byProject, noProjectMicros, unknownCount, whole };
}
