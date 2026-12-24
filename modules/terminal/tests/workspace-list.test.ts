// The one list of what an agent has open: terminals, jobs, ports and browser tabs, each with whose it is, what it is for, and why it stays or when it closes.
import test from "node:test";
import assert from "node:assert/strict";
import { handlers, periodic } from "../impl.ts";
import { bindHost, bindPlace, bindWorkspaces, bindWorkspaceJobs } from "../projections.ts";
import type { TermCtx } from "../projections.ts";
import { codeOf, fakeHost, harness, reset } from "../fixtures/harness.ts";

interface Row {
  kind: "terminal" | "job" | "server" | "tab";
  id: string;
  name: string;
  agentId: string;
  personId?: string;
  threadId?: string;
  projectId?: string;
  where?: string;
  lastUsedAt?: number;
  stays?: string;
  closesAt?: number;
}
type Call = (ctx: TermCtx, input: object) => Promise<{ terminalId: string; terminal: { terminalId: string }; rows: Row[] }>;
const h = handlers as unknown as Record<string, Call>;
const MIN = 60_000;
let keys = 0;
const idem = (): string => `idem_list_${++keys}`;

function setup(o: { tabs?: unknown[]; noTabs?: boolean } = {}) {
  reset();
  const hn = harness();
  bindHost(fakeHost({ "echo hi": { exitCode: 0, output: "hi" } }).host);
  bindWorkspaces(true);
  bindPlace(async () => ({ team: true, agentComputer: false, runsOn: "space" as const }));
  const job = (jobId: string, state: string, name: string) => ({ jobId, name, command: name, state, restart: "never", restarts: 0 });
  const jobs = [job("job_aaaaaaaaaaaa", "running", "web"), job("job_bbbbbbbbbbbb", "done", "old")];
  bindWorkspaceJobs({
    list: async () => jobs as never,
    ports: async () => [{ port: 3000, program: "node" }],
    start: async (_a, spec) => {
      const made = job("job_cccccccccccc", "running", spec.name);
      jobs.push(made);
      return made as never;
    },
    stop: async () => null,
  });
  const lookups = async (cap: string, input: unknown): Promise<unknown> => {
    const i = input as { threadId?: string; agentId?: string };
    if (cap === "threads.get")
      return { thread: { threadId: i.threadId, kind: "chat", agents: [{ agentId: "agt_dex" }], ...(i.threadId === "thr_work" ? { projectId: "prj_site" } : {}) } };
    if (cap === "agents.get") return { agent: { agentId: i.agentId, name: "Dex", ownerId: "usr_dana", kind: "teammate" } };
    if (cap === "computers.agent_tabs") {
      if (o.noTabs) throw new Error("browser is away");
      return { tabs: o.tabs ?? [] };
    }
    return undefined;
  };
  const agent = (thread: string): TermCtx => ({ ...hn.as({ kind: "agent", id: "agt_dex" }, "usr_dana", "run_1"), thread, call: lookups as never });
  const person: TermCtx = { ...hn.ctx, call: lookups as never };
  const run = async (thread: string, session: string): Promise<string> =>
    (await h["terminal.run"]!(agent(thread), { command: "echo hi", session, idempotencyKey: idem() })).terminalId;
  const list = async (ctx: TermCtx, input: object): Promise<Row[]> => (await h["terminal.workspace_list"]!(ctx, input)).rows;
  return { hn, agent, person, run, list };
}

test("an agent view lists its terminals with when each closes, its live jobs and its open ports", async () => {
  const s = setup();
  const id = await s.run("thr_work", "build");
  const at = s.hn.clock.t;
  const mine = (await h["terminal.open"]!(s.person, { own: true, agentId: "agt_dex", idempotencyKey: idem() })).terminal.terminalId;
  const rows = await s.list(s.person, { agentId: "agt_dex" });
  const term = rows.find((r) => r.id === id)!;
  assert.equal(term.kind, "terminal");
  assert.equal(term.name, "build");
  assert.equal(term.threadId, "thr_work");
  assert.equal(term.projectId, "prj_site");
  assert.equal(term.closesAt, at + 24 * 60 * MIN);
  assert.equal(term.stays, undefined);
  assert.equal(rows.find((r) => r.id === mine)!.stays, "person");
  assert.equal(rows.find((r) => r.id === mine)!.personId, "usr_dana");
  assert.deepEqual(rows.filter((r) => r.kind === "job").map((r) => [r.name, r.stays]), [["web", "running"]]);
  assert.deepEqual(rows.filter((r) => r.kind === "server").map((r) => [r.name, r.stays]), [["Port 3000 (node)", "running"]]);
});

test("the time it says is the time it closes: 5 minutes after the job ends", async () => {
  const s = setup();
  const id = await s.run("thr_work", "build");
  const { consumers } = await import("../impl.ts");
  consumers["terminal.tab_thread_closed"].run(s.person, { payload: { threadId: "thr_work" } });
  const closesAt = (await s.list(s.person, { agentId: "agt_dex" })).find((r) => r.id === id)!.closesAt!;
  assert.equal(closesAt, s.hn.clock.t + 5 * MIN);
  s.hn.advance(5 * MIN - 1);
  await periodic["terminal.tab_tidy"].run(s.person);
  assert.ok((await s.list(s.person, { agentId: "agt_dex" })).some((r) => r.id === id));
  s.hn.advance(1);
  await periodic["terminal.tab_tidy"].run(s.person);
  assert.ok(!(await s.list(s.person, { agentId: "agt_dex" })).some((r) => r.id === id));
});

test("a project view lists only what belongs to that project, jobs it started among them", async () => {
  const s = setup({ tabs: [{ id: "t1", name: "Docs", where: "shared", threadId: "thr_work" }, { id: "t2", name: "Other", where: "shared", threadId: "thr_else" }] });
  const inside = await s.run("thr_work", "build");
  await s.run("thr_else", "other");
  await h["terminal.job.start"]!(s.agent("thr_work"), { command: "serve", idempotencyKey: idem() });
  const rows = await s.list(s.person, { projectId: "prj_site" });
  assert.deepEqual(rows.map((r) => r.id).sort(), [inside, "job_cccccccccccc", "t1"].sort());
});

test("browser tabs are on the same list; a browser that cannot answer leaves the rest", async () => {
  const s = setup({ tabs: [{ id: "t1", name: "Docs", where: "own", stays: "typed" }] });
  const tab = (await s.list(s.person, { agentId: "agt_dex" })).find((r) => r.kind === "tab")!;
  assert.deepEqual([tab.name, tab.where, tab.stays, tab.agentId], ["Docs", "own", "typed", "agt_dex"]);
  const broken = setup({ noTabs: true });
  await broken.run("thr_work", "build");
  assert.ok((await broken.list(broken.person, { agentId: "agt_dex" })).some((r) => r.kind === "terminal"));
});

test("an agent reads only its own list", async () => {
  const s = setup();
  await assert.rejects(() => s.list(s.agent("thr_work"), { agentId: "agt_other" }), (e) => codeOf(e) === "permission.role_lacks_permission");
});
