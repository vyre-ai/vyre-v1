// toolsFor (ARCH 6.7, 4.13): what a turn may be offered. Filters, in order: engineer toolset, the agent's allow and deny lists, plan mode, and in an Ask pane the asker's level on the scope.
// This list is what the model sees; the invoke pipeline still intersects agent and asker access on every call, so a tool being listed never grants anything.
import { builtinDenied } from "./builtins.ts";
import { LEVEL_RANK } from "./types.ts";
import type { AgentRules, Catalog, Level, Refusal, ThreadFacts, ToolCtx, ToolDef, ToolSet } from "./types.ts";

/** The one write an Ask pane offers a view-only person: it stores a drafted change for the editors and writes nothing else (ARCH 4.13). */
export const ASK_VIEW_EXTRAS: ReadonlySet<string> = new Set(["access.propose_change"]);

/** In a task thread the agent finishes every turn with one of these, so they are in its list without a search. A request (Answer, Review, Approve, Unblock) ends with tasks_act. */
export const TASK_BATON_TOOLS: ReadonlySet<string> = new Set([
  "task_submit",
  "task_ask",
  "task_block",
  "task_review",
  "task_decide",
  "tasks_take",
  "tasks_act",
]);

export interface AccessDeps {
  catalog: Catalog;
  /** The frozen default listed set (about 60 tool names, docs/frozen/agent-tools.md). Every other tool is found with tool_search (ruling 8). */
  defaults: ReadonlySet<string>;
  /** authorize(asker, scope).scope.level, or null when the asker has no access to the scope. */
  levelFor(asker: string, scope: { type: string; id: string }): Level | null;
  /** Does the asker hold engineer.mcp? The engineer toolset is never offered otherwise. */
  canEngineer?(asker: string): boolean;
}

/** An agent's allow and deny lists name a tool by its own name or by its group. */
export const listsTool = (list: readonly string[] | undefined, t: Pick<ToolDef, "name" | "toolset">): boolean =>
  list !== undefined && (list.includes(t.name) || list.includes(t.toolset));

/** "May not use" forgives how a name is written, because obeying it can only take away: the dotted spelling ("records.query"), capitals, and an engine's own word ("Bash"). "Only these" stays exact. */
const forbids = (list: readonly string[] | undefined, t: ToolDef): boolean =>
  listsTool(list, t) ||
  (list ?? []).some((given) => {
    const plain = plainName(given);
    const meant = builtinDenied(plain);
    return plain === t.name || plain === t.toolset || given === t.cap || meant === t.name || meant === t.toolset;
  });
export const plainName = (given: string): string =>
  given.trim().replace(/^mcp__[^_]+__/, "").replaceAll(".", "_").toLowerCase();

/** The one rule for an agent's "may not use" and "only these", for every engine and every way a call arrives. */
export function agentAllows(rules: AgentRules | undefined, t: ToolDef): boolean {
  if (forbids(rules?.deny, t)) return false;
  return !rules?.allow?.length || listsTool(rules.allow, t);
}

/** The rule as the agent's record holds it. */
export function rulesOf(agent: { toolsAllowed?: readonly string[]; toolsDenied?: readonly string[] } | undefined): AgentRules {
  return {
    ...(agent?.toolsAllowed?.length ? { allow: agent.toolsAllowed } : {}),
    ...(agent?.toolsDenied?.length ? { deny: agent.toolsDenied } : {}),
  };
}

export function canSearch(catalog: Catalog, rules: AgentRules | undefined): boolean {
  const search = catalog.byName("tool_search");
  return search !== undefined && agentAllows(rules, search);
}

export function askLevel(deps: AccessDeps, asker: string, thread: ThreadFacts): Level | null {
  if (thread.kind !== "ask") return "manage";
  return thread.scope ? deps.levelFor(asker, thread.scope) : "view"; // an Ask pane with no scope gets the narrowest set
}

/** Level rule for an Ask pane: view = read tools at view plus the propose-change extra; use and above = everything up to that level. */
export function allowedAtLevel(level: Level, t: ToolDef): boolean {
  if (LEVEL_RANK[t.level] > LEVEL_RANK[level]) return false;
  if (level === "view") return t.effects === "read" || ASK_VIEW_EXTRAS.has(t.cap);
  return true;
}

/** The objects an Ask can be pinned to: the pane changes that one thing and nothing else. A folder, a project or a place holds many things, so its Ask is bounded by the level alone. */
const ONE_OBJECT: ReadonlySet<string> = new Set([
  "record",
  "file",
  "task",
  "run",
  "site",
  "form",
  "automation",
  "agent",
]);
/** Writes that change nothing outside the pane: a drafted change for the editors, asking for access or a key. */
const ASK_ANYWHERE: ReadonlySet<string> = new Set([...ASK_VIEW_EXTRAS, "access.request", "vault.request"]);

function pointed(input: unknown, pointer: string): unknown {
  let at = input;
  for (const key of pointer.split("/").slice(1))
    at = at !== null && typeof at === "object" ? (at as Record<string, unknown>)[key] : undefined;
  return at;
}

/** May this call go ahead in an Ask pinned to one object? It reads anything the person can read, writes in the pane's own thread, and changes only the object the pane is about. */
export function reachesScope(t: ToolDef, thread: ThreadFacts, input: unknown): boolean {
  const scope = thread.scope;
  if (thread.kind !== "ask" || !scope || !ONE_OBJECT.has(scope.type) || t.effects === "read" || ASK_ANYWHERE.has(t.cap))
    return true;
  if (!t.resource) return false;
  const id = pointed(input, t.resource.id);
  return t.resource.type === "thread" ? id === thread.threadId : t.resource.type === scope.type && id === scope.id;
}

/** Null when the tool may be offered, else why not. */
export function refusalFor(deps: AccessDeps, ctx: ToolCtx, t: ToolDef, level: Level | null): Refusal | null {
  if (t.toolset === "engineer" && deps.canEngineer?.(ctx.asker) !== true) return "engineer";
  // in a task's chat an agent can always hand in, ask or say it is stuck, unless the list forbids that tool by name
  const ends = ctx.thread.scope?.type === "task" && TASK_BATON_TOOLS.has(t.name) && !forbids(ctx.rules?.deny, t);
  if (!ends && !agentAllows(ctx.rules, t)) return "agent_denied";
  if (ctx.thread.planMode && (t.planMode === "blocked" || t.effects === "outward")) return "plan_mode";
  if (level === null) return "no_access";
  if (ctx.thread.kind === "ask" && !allowedAtLevel(level, t)) return "ask_level";
  return null;
}

export function toolsFor(deps: AccessDeps, ctx: ToolCtx): ToolSet {
  const level = askLevel(deps, ctx.asker, ctx.thread);
  const listed: ToolDef[] = [];
  const searchable: ToolDef[] = [];
  const inTask = ctx.thread.scope?.type === "task";
  for (const t of deps.catalog.all) {
    if (refusalFor(deps, ctx, t, level) !== null) continue;
    (deps.defaults.has(t.name) || (inTask && TASK_BATON_TOOLS.has(t.name)) ? listed : searchable).push(t);
  }
  // an agent whose lists leave it no tool_search could never find the rest of what it may use: then all of it is listed
  if (!canSearch(deps.catalog, ctx.rules)) return { level, listed: [...listed, ...searchable], searchable: [] };
  return { level, listed, searchable };
}

/** tool_search: rank the deferred tools the asker may use by how many query words hit the name, toolset or summary. Names and schemas come back; calling them is then allowed. */
export function searchTools(searchable: readonly ToolDef[], query: string, limit = 8): ToolDef[] {
  const words = query
    .toLowerCase()
    .split(/[^a-z0-9_]+/)
    .filter((w) => w.length > 1);
  if (words.length === 0) return [];
  const scored: Array<{ t: ToolDef; s: number }> = [];
  for (const t of searchable) {
    const name = t.name.toLowerCase(),
      rest = `${t.toolset} ${t.summary}`.toLowerCase();
    let s = 0;
    for (const w of words) s += (name.includes(w) ? 3 : 0) + (rest.includes(w) ? 1 : 0);
    if (s > 0) scored.push({ t, s });
  }
  scored.sort((a, b) => b.s - a.s || a.t.name.localeCompare(b.t.name));
  return scored.slice(0, limit).map((x) => x.t);
}
