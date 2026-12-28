// One call gathers the reads a page needs first (Home, a chat or a project), so a slow link pays one round trip instead of dozens.
import { raise } from "../projections.ts";
import type { HomeCtx } from "../projections.ts";

type Job = { cap: string; input: Record<string, unknown> };
type Result = { ok: true; data: unknown } | { ok: false };

const rec = (v: unknown): Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const canonical = (v: unknown): string => {
  if (v === null || typeof v !== "object") return JSON.stringify(v) ?? "null";
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  const o = v as Record<string, unknown>;
  const keys = Object.keys(o)
    .filter((k) => o[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`).join(",")}}`;
};
const keyOf = (j: Job): string => `${j.cap}\u0000${canonical(j.input)}`;

function agentOf(raw: unknown): string {
  const thread = rec(rec(raw).thread);
  const agents = Array.isArray(thread.agents) ? thread.agents : [];
  const rows = agents.map(rec);
  const lead = rows.find((a) => str(a.mode) === "lead");
  if (lead) return str(lead.agentId);
  const only = rows[0];
  if (rows.length === 1 && only) return str(only.agentId);
  return "";
}

export async function page(ctx: HomeCtx, rawInput: unknown): Promise<unknown> {
  if (!ctx.call) raise(ctx, "internal.unavailable", "home.page needs the capability caller");
  const call = ctx.call;
  const inp = rec(rawInput);
  const which = str(inp.page);
  if (which !== "home" && which !== "chat" && which !== "project") {
    raise(ctx, "validation.bad_input", "home.page needs page home, chat or project");
  }
  const results = new Map<string, Result>();
  const asked: Job[] = [];
  const ask = async (job: Job): Promise<unknown> => {
    const key = keyOf(job);
    const had = results.get(key);
    if (had) return had.ok ? had.data : undefined;
    try {
      const data = await call(job.cap, job.input);
      results.set(key, { ok: true, data });
      return data;
    } catch {
      results.set(key, { ok: false });
      return undefined;
    }
  };
  const askAll = async (jobs: Job[]): Promise<void> => {
    for (const job of jobs) {
      const key = keyOf(job);
      if (!results.has(key) && !asked.some((a) => keyOf(a) === key)) asked.push(job);
    }
    await Promise.all(jobs.map((job) => ask(job)));
  };
  const got = (cap: string, input: Record<string, unknown> = {}): unknown => {
    const r = results.get(keyOf({ cap, input }));
    return r && r.ok ? r.data : undefined;
  };

  const base: Job[] = [
    { cap: "identity.whoami", input: {} },
    { cap: "connections.list", input: {} },
    { cap: "access.principals.list", input: {} },
    { cap: "access.groups.list", input: {} },
    { cap: "agents.list", input: { limit: 500 } },
    { cap: "spaces.switcher", input: {} },
    { cap: "spaces.get", input: {} },
    { cap: "settings.kit.get", input: {} },
    { cap: "goals.list", input: { scope: "mine" } },
    { cap: "projects.list", input: { mine: true, limit: 200 } },
    { cap: "chat.recent", input: { filter: "all", limit: 500 } },
    { cap: "runs.count", input: { scope: "mine", statuses: ["running"] } },
    { cap: "dashboard.get", input: {} },
    { cap: "spaces.mine", input: {} },
    { cap: "notifications.away.get", input: {} },
    { cap: "tasks.needs_you", input: { limit: 200 } },
    { cap: "tasks.count_needs_you", input: {} },
    { cap: "home.checklist", input: {} },
    { cap: "sessions.old_work", input: {} },
    { cap: "mcp.oauth.waiting", input: {} },
    { cap: "engine.spend.by_space", input: {} },
  ];
  if (which === "chat" || which === "project") base.push({ cap: "talk.status", input: {} });
  await askAll(base);

  const who = rec(got("identity.whoami", {}));
  const personId = str(rec(who.principal).id);
  const second: Job[] = [];
  if (personId) second.push({ cap: "agents.assistant_of", input: { personId } });
  if (str(rec(rec(got("spaces.get", {})).space).logoFileId)) second.push({ cap: "spaces.image", input: {} });
  second.push({ cap: "console.nav", input: {} });
  await askAll(second);

  const askBrain = async (threadId: string, agentId: string): Promise<void> => {
    await askAll([
      { cap: "agents.get", input: { agentId } },
      { cap: "engine.accounts.list", input: { place: "chat" } },
      { cap: "engine.usage.get", input: { threadId, agentId } },
      { cap: "engine.models.list", input: { threadId, agentId, probe: false } },
      { cap: "engine.account.resolve", input: { threadId, agentId, dry: true } },
    ]);
    const accountsRaw = got("engine.accounts.list", { place: "chat" });
    const accounts = (Array.isArray(rec(accountsRaw).accounts) ? (rec(accountsRaw).accounts as unknown[]) : []).map(rec);
    const usable = accounts.filter((a) => {
      if (a.usable === false) return false;
      const status = str(a.status);
      return status === "ok" || status === "untested";
    });
    const picked = rec(got("engine.models.list", { threadId, agentId, probe: false })).picked;
    const pickedRef = str(rec(picked).accountRef);
    const paying = str(rec(got("engine.account.resolve", { threadId, agentId, dry: true })).accountRef);
    const refOf = (a: Record<string, unknown>): string => str(a.ref) || str(a.accountRef);
    const selected =
      usable.find((a) => refOf(a) === paying && paying.length > 0) ??
      usable.find((a) => refOf(a) === pickedRef && pickedRef.length > 0) ??
      usable[0];
    const account = str(rec(selected).ref) || str(rec(selected).accountRef);
    const refreshInput: Record<string, unknown> = { threadId, refresh: true };
    if (account) refreshInput.accountRef = account;
    await askAll([{ cap: "engine.models.list", input: refreshInput }]);
  };

  if (which === "chat") {
    const threadId = str(inp.threadId);
    if (!threadId) raise(ctx, "validation.bad_input", "home.page chat needs threadId");
    await askAll([
      { cap: "threads.list", input: { kind: ["chat"], mine: true, order: "latest", limit: 40 } },
      { cap: "threads.get", input: { threadId } },
      { cap: "chat.messages.list", input: { threadId, limit: 80 } },
      { cap: "tasks.needs_you", input: { askedIn: threadId } },
      { cap: "forum.from_chat", input: { threadId } },
      {
        cap: "threads.list",
        input: { parentThreadId: threadId, kind: ["thread"], order: "latest", limit: 200 },
      },
      { cap: "engine.live_turns", input: { threadId } },
      { cap: "engine.live_turns", input: { threadId, replies: true } },
      { cap: "engine.crew.status", input: { threadId } },
      { cap: "runs.tree.find", input: { threadId, active: true } },
      { cap: "engine.work.view", input: { threadId } },
    ]);
    const agentId = agentOf(got("threads.get", { threadId }));
    if (agentId) await askBrain(threadId, agentId);
  }

  if (which === "project") {
    const projectId = str(inp.projectId);
    if (!projectId) raise(ctx, "validation.bad_input", "home.page project needs projectId");
    const rawTz = inp.tzOffsetMin;
    const tzOffsetMin = typeof rawTz === "number" && Number.isFinite(rawTz) ? Math.trunc(rawTz) : 0;
    await askAll([
      { cap: "projects.get", input: { projectId } },
      { cap: "projects.members.list", input: { projectId } },
      {
        cap: "threads.list_with_state",
        input: { projectId, state: "all", tzOffsetMin, limit: 100 },
      },
      { cap: "sessions.list", input: { projectId, limit: 100 } },
      { cap: "agents.list", input: { section: "personal", limit: 100 } },
      { cap: "access.reach", input: { items: [{ type: "project", id: projectId }] } },
    ]);
    const project = rec(rec(got("projects.get", { projectId })).project);
    const channelId = str(project.channelId);
    const folderId = str(project.folderId);
    const recordId = str(project.recordId);
    const next: Job[] = [];
    if (channelId) next.push({ cap: "channels.get", input: { channelId } });
    if (folderId) next.push({ cap: "files.list", input: { folder: folderId, limit: 1 } });
    if (recordId) {
      next.push({
        cap: "access.shares_of",
        input: { resource: { type: "record", id: recordId } },
      });
    }
    await askAll(next);
    let main = str(rec(rec(got("channels.get", channelId ? { channelId } : {})).channel).mainThreadId);
    if (!main) {
      const listed = rec(got("threads.list_with_state", { projectId, state: "all", tzOffsetMin, limit: 100 }));
      const rows = Array.isArray(listed.threads) ? (listed.threads as unknown[]).map(rec) : [];
      const row = rows.find((r) => str(r.kind) === "chat") ?? rows[0];
      main = row ? str(row.threadId) : "";
    }
    if (main) {
      await askAll([
        { cap: "chat.messages.list", input: { threadId: main, limit: 80 } },
        { cap: "threads.get", input: { threadId: main } },
        { cap: "tasks.needs_you", input: { askedIn: main } },
        { cap: "forum.from_chat", input: { threadId: main } },
        {
          cap: "threads.list",
          input: { parentThreadId: main, kind: ["thread"], order: "latest", limit: 200 },
        },
        { cap: "engine.live_turns", input: { threadId: main } },
        { cap: "engine.live_turns", input: { threadId: main, replies: true } },
        { cap: "engine.crew.status", input: { threadId: main } },
        { cap: "runs.tree.find", input: { threadId: main, active: true } },
        { cap: "engine.work.view", input: { threadId: main } },
      ]);
      const agentId = agentOf(got("threads.get", { threadId: main }));
      if (agentId) await askBrain(main, agentId);
    }
  }

  const answers = asked.flatMap((job) => {
    const r = results.get(keyOf(job));
    return r && r.ok ? [{ cap: job.cap, input: job.input, data: r.data }] : [];
  });
  return { answers };
}
