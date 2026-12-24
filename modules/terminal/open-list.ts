// The one list of what agents have open (design part 22): terminals, background jobs, open ports and browser tabs, each with whose it is, the chat it is for, and why it stays or when it closes. An agent view
// and a project view are the same rows, filtered. The closing times come from tab-tidy.ts, the code that closes. Nothing here wakes a computer or a browser.
import { actorOf, boundWorkspaceJobs, ensure, raise, sessionOf, SESSION_SELECT } from "./projections.ts";
import type { TermCtx } from "./projections.ts";
import { foreign, fresh, mayKnow, needWorkspace, terminalHint } from "./handlers/sessions.ts";
import type { Facts } from "./handlers/sessions.ts";
import { createFate } from "./tab-tidy.ts";

export interface OpenRow {
  kind: "terminal" | "job" | "server" | "tab";
  id: string;
  name: string;
  agentId: string;
  personId?: string;
  threadId?: string;
  projectId?: string;
  where?: "shared" | "own";
  lastUsedAt?: number;
  stays?: "person" | "running" | "watched" | "held" | "waiting" | "typed" | "in_front" | "busy";
  closesAt?: number;
}

type BrowserTab = Pick<OpenRow, "id" | "name" | "where" | "threadId" | "lastUsedAt" | "stays" | "closesAt">;

const OPEN_TABS =
  "SELECT s.terminal_id AS id, t.kind AS kind, t.actor AS actor, COALESCE(u.thread_id, t.thread_id) AS thread FROM terminal_sessions s LEFT JOIN terminal_tabs t ON t.terminal_id = s.terminal_id LEFT JOIN terminal_tab_use u ON u.terminal_id = s.terminal_id WHERE s.closed_at IS NULL AND s.agent_id = ?";

/** What the caller may be told is what terminal.list tells them: someone else's own terminal is only said to be there. */
async function terminals(ctx: TermCtx, agentId: string, watched: (id: string) => boolean): Promise<OpenRow[]> {
  const me = actorOf(ctx);
  const tabs = new Map(
    (ctx.db.all(OPEN_TABS, agentId) as Array<{ id: string; kind: string | null; actor: string | null; thread: string | null }>).map((r) => [r.id, r]),
  );
  const fate = createFate(ctx, watched);
  const seen = (
    ctx.db.all(`${SESSION_SELECT} WHERE s.closed_at IS NULL AND s.agent_id = ? ORDER BY s.last_active_at DESC, s.terminal_id DESC`, agentId) as Array<Record<string, unknown>>
  )
    .map(sessionOf)
    .filter((x) => x.host === "agent_computer")
    .map((x) => fresh(ctx, x))
    .filter((x) => x.owner === me || ctx.authorize({ perm: null, level: "view" }, { type: "terminal", id: x.terminalId }).effect === "allow");
  const facts: Facts = new Map();
  const rows: OpenRow[] = [];
  for (const x of seen) {
    if (!(await mayKnow(ctx, x, facts))) continue;
    if (await foreign(ctx, x, facts)) {
      rows.push({ kind: "terminal", id: x.terminalId, name: terminalHint(x).name, agentId });
      continue;
    }
      const tab = tabs.get(x.terminalId);
    const byAgent = (tab?.kind === "agent" || tab?.kind === "helper") && tab.actor?.startsWith("agt_") === true;
    rows.push({
      kind: "terminal",
      id: x.terminalId,
      name: x.name,
      agentId,
      lastUsedAt: x.lastActiveAt,
      ...(tab?.thread ? { threadId: tab.thread } : {}),
      ...(byAgent ? fate(x) : { stays: "person" as const, personId: x.owner }),
    });
  }
  return rows;
}

/** Jobs that are still going, and the ports being listened on. A computer that is asleep, or a host with none, has neither. */
async function machine(ctx: TermCtx, agentId: string): Promise<OpenRow[]> {
  const fleet = boundWorkspaceJobs();
  if (!fleet) return [];
  const thread = new Map(
    (ctx.db.all("SELECT job_id, thread_id FROM terminal_job_thread WHERE agent_id = ?", agentId) as Array<{ job_id: string; thread_id: string }>).map((r) => [r.job_id, r.thread_id]),
  );
  const jobs = (await fleet.list(agentId))
    .filter((j) => j.state === "starting" || j.state === "running" || j.state === "restarting")
    .map((j): OpenRow => {
      const from = thread.get(j.jobId);
      return { kind: "job", id: j.jobId, name: j.name, agentId, stays: "running", ...(from ? { threadId: from } : {}) };
    });
  const ports = ((await fleet.ports?.(agentId)) ?? []).map((p): OpenRow => ({
    kind: "server",
    id: `port:${p.port}`,
    name: p.program ? `Port ${p.port} (${p.program})` : `Port ${p.port}`,
    agentId,
    stays: "running",
  }));
  return [...jobs, ...ports];
}

const reason = (e: unknown): string => (e instanceof Error ? e.message.slice(0, 120) : "unknown");

async function browserTabs(ctx: TermCtx, agentId: string): Promise<OpenRow[]> {
  if (!ctx.call) return [];
  try {
    const got = (await ctx.call("computers.agent_tabs", { agentId })) as { tabs?: BrowserTab[] } | undefined;
    return (got?.tabs ?? []).map((t) => ({ ...t, kind: "tab", agentId }));
  } catch (e) {
    // the rest of the list is still true without them
    ctx.log.warn("terminal: the browser tabs could not be listed", { agentId, reason: reason(e) });
    return [];
  }
}

/** Each row's project, from its chat; one question for each chat. */
async function withProjects(ctx: TermCtx, rows: OpenRow[]): Promise<OpenRow[]> {
  const project = new Map<string, string | undefined>();
  const unread = new Set<string>();
  for (const r of rows) {
    if (r.threadId === undefined || !ctx.call) continue;
    if (!project.has(r.threadId)) {
      try {
        const got = (await ctx.call("threads.get", { threadId: r.threadId })) as { thread?: { projectId?: string } } | undefined;
        project.set(r.threadId, got?.thread?.projectId);
      } catch (e) {
        // a chat this person cannot read names no project
        ctx.log.warn("terminal: a chat's project could not be read", { reason: reason(e) });
        unread.add(r.threadId);
        project.set(r.threadId, undefined);
      }
    }
    if (unread.has(r.threadId)) {
      delete r.threadId;
      continue;
    }
    const p = project.get(r.threadId);
    if (p !== undefined) r.projectId = p;
  }
  return rows;
}

export async function workspaceList(
  ctx: TermCtx,
  input: { agentId?: string; projectId?: string },
  watched: (terminalId: string) => boolean,
): Promise<{ rows: OpenRow[] }> {
  ensure(ctx.db);
  const self = ctx.principal.kind === "agent" ? ctx.principal.id : undefined;
  if (self !== undefined && input.agentId !== undefined && input.agentId !== self)
    raise(ctx, "permission.role_lacks_permission", "An agent reads its own list only.", { reason: "not_your_computer" });
  const one = input.agentId ?? self;
  if (one === undefined && input.projectId === undefined) raise(ctx, "validation.bad_input", "Name an agent or a project.");
  const agents = one
    ? [one]
    : (ctx.db.all("SELECT DISTINCT agent_id FROM terminal_sessions WHERE host = 'agent_computer' AND agent_id IS NOT NULL") as Array<{ agent_id: string }>).map((r) => r.agent_id);
  const rows: OpenRow[] = [];
  for (const agentId of agents) {
    try {
      await needWorkspace(ctx, agentId);
    } catch (e) {
      // asked about one agent: say why. In a project's view an agent this person may not see is left out
      if (one !== undefined) throw e;
      continue;
    }
    rows.push(...(await terminals(ctx, agentId, watched)), ...(await machine(ctx, agentId)), ...(await browserTabs(ctx, agentId)));
  }
  const named = await withProjects(ctx, rows);
  return { rows: input.projectId === undefined ? named : named.filter((r) => r.projectId === input.projectId) };
}
