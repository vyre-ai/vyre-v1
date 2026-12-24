// Real money, tagged (handlers/cost.ts, DESIGN-kernel L59): a call made in a chat lands on that chat's and its project's totals, by the tool or key it went through; a plan adds nothing; a paid tool's
// charge is a row of its own; and one read adds a project up by tool, by day and by chat.
import test from "node:test";
import assert from "node:assert/strict";
import { byProject, bySpace, cachedZone, forgetProjects, forgetZones, spaceZone, latestTurn, monthIn, moneyOf, recordToolCost, toolOf } from "../handlers/cost.ts";
import { consumers } from "../impl.ts";
import { spendChargeCap } from "../handlers/budget.ts";
import { recordUsage } from "../handlers/spend.ts";
import { asServer, harness } from "../fixtures/harness.ts";
import type { Harness } from "../fixtures/harness.ts";
import { scriptedProvider } from "../../../agent/src/turn-engine/scripted-session.ts";
import { until } from "../../../agent/src/turn-engine/harness.ts";
import type { EngineCtx } from "../projections.ts";

const DANA = { kind: "person" as const, id: "usr_dana" };
const HOST = { kind: "service" as const, id: "svc_host" };
const done = [{ type: "text" as const, text: "Done." }, { type: "done" as const }];

/** A ctx whose chats are in the given projects. */
const inProjects = (ctx: EngineCtx, of: Record<string, string>, over: Partial<EngineCtx> = {}): EngineCtx => ({
  ...ctx,
  call: async (cap, input, as) => {
    if (cap === "agents.line") return { line: [] };
    if (cap !== "threads.get") return ctx.call!(cap, input, as);
    const id = String((input as { threadId: string }).threadId);
    // thr_secret is in the project but its title is not the asker's to read
    return { thread: of[id] ? { scopeType: "project", scopeId: of[id], ...(id === "thr_secret" ? {} : { title: `Chat ${id}` }) } : {} };
  },
  ...over,
});

const turnRows = new Map<string, { info?: unknown }>();
/** A turn that ran in this chat, ready to be metered. */
async function turnIn(h: Harness, thread: string, account?: { kind: string; provider: string }): Promise<string> {
  const p = scriptedProvider({ script: done });
  const engine = h.runtime({ openSession: p.openSession, schedule: () => () => {} });
  engine.openThread({ id: thread, kind: "chat", starter: "usr_dana", agents: [{ id: "agt_intake", mode: "lead", model: "claude-sonnet-5-5" }] });
  engine.receive({ threadId: thread, author: DANA, body: "go" });
  await until(() => engine.turns(thread)[0]?.state === "completed");
  const row = engine.turns(thread)[0]!;
  if (account) (row as { info?: unknown }).info = { account: { ref: "#K", driver: "api", ...account } };
  turnRows.set(row.id, row as { info?: unknown });
  return row.id;
}

test("a key's call in a chat lands on that chat's and its project's totals, named by the key's provider", async () => {
  forgetProjects();
  const h = harness();
  const ctx = inProjects(h.ctx, { thr_a: "prj_1", thr_b: "prj_2" });
  await recordUsage(asServer(ctx), { turnId: await turnIn(h, "thr_a", { kind: "api_key", provider: "anthropic" }), tokensIn: 100, tokensOut: 20, costMicros: 4_000 });
  await recordUsage(asServer(ctx), { turnId: await turnIn(h, "thr_b", { kind: "api_key", provider: "openai" }), tokensIn: 100, tokensOut: 20, costMicros: 9_000 });
  const one = await byProject(ctx, { projectId: "prj_1" });
  assert.equal(one.totalMicros, 4_000);
  assert.deepEqual(one.byTool, [{ tool: "model:anthropic", micros: 4_000 }]);
  assert.deepEqual(one.byThread, [{ threadId: "thr_a", title: "Chat thr_a", micros: 4_000 }]);
  assert.equal((await byProject(ctx, { projectId: "prj_2" })).totalMicros, 9_000, "the other project has its own");
  assert.equal((await byProject(ctx, { projectId: "prj_3" })).totalMicros, 0);
});

test("a call on a subscription adds nothing, whatever the caller says, and shows nowhere", async () => {
  forgetProjects();
  const h = harness();
  const ctx = inProjects(h.ctx, { thr_a: "prj_1" });
  await recordUsage(asServer(ctx), { turnId: await turnIn(h, "thr_a", { kind: "subscription", provider: "anthropic" }), tokensIn: 100, tokensOut: 20, costMicros: 7_777 });
  const r = await byProject(ctx, { projectId: "prj_1" });
  assert.deepEqual(r, { projectId: "prj_1", name: "", totalMicros: 0, byTool: [], byDay: [], byThread: [], otherMicros: 0, unknownCount: [] });
  assert.equal(moneyOf({ kind: "subscription" }, 5), 0);
  assert.equal(moneyOf({ kind: "api_key" }, 5), 5);
  assert.equal(toolOf({ kind: "subscription", provider: "anthropic" }), "plan:anthropic");
  assert.equal(toolOf({ kind: "api_key", provider: "anthropic" }), "model:anthropic");
});

test("a paid tool's charge is a row in its chat and project; a charge of nothing is not a row; only the server records one", async () => {
  forgetProjects();
  const host = harness({ principal: HOST });
  const ctx = inProjects(host.ctx, { thr_a: "prj_1" });
  assert.deepEqual(await recordToolCost(ctx, { tool: "resend", costMicros: 400, threadId: "thr_a" }), { recorded: true });
  assert.deepEqual(await recordToolCost(ctx, { tool: "instantly", costMicros: 1_200, threadId: "thr_a" }), { recorded: true });
  assert.deepEqual(await recordToolCost(ctx, { tool: "resend", costMicros: 0, threadId: "thr_a" }), { recorded: false });
  assert.deepEqual(await recordToolCost(ctx, { tool: "resend", costMicros: 50 }), { recorded: true }, "a charge in no chat belongs to no project");
  const r = await byProject(ctx, { projectId: "prj_1" });
  assert.equal(r.totalMicros, 1_600);
  assert.deepEqual(r.byTool, [{ tool: "instantly", micros: 1_200 }, { tool: "resend", micros: 400 }]);
  await assert.rejects(() => recordToolCost(inProjects(harness().ctx, {}), { tool: "resend", costMicros: 5 }), /for the server/);
  await assert.rejects(() => recordToolCost(ctx, { tool: "resend", costMicros: -1 }), /whole number/);
});

test("the sum is by tool, by day and by chat for a period, keys and tools together, and only for someone who may see the project", async () => {
  forgetProjects();
  const h = harness({ principal: HOST });
  const ctx = inProjects(h.ctx, { thr_a: "prj_1", thr_b: "prj_1" });
  const DAY = 86_400_000;
  const at = (t: number): EngineCtx => ({ ...ctx, now: () => t });
  await recordToolCost(at(10 * DAY), { tool: "resend", costMicros: 100, threadId: "thr_a" });
  await recordToolCost(at(11 * DAY), { tool: "resend", costMicros: 200, threadId: "thr_b" });
  await recordToolCost(at(11 * DAY + 5), { tool: "instantly", costMicros: 300, threadId: "thr_b" });
  const all = await byProject(ctx, { projectId: "prj_1", from: 0 });
  assert.equal(all.totalMicros, 600);
  assert.deepEqual(all.byDay, [{ day: "1970-01-12", micros: 500 }, { day: "1970-01-11", micros: 100 }]);
  assert.deepEqual(all.byThread, [{ threadId: "thr_b", title: "Chat thr_b", micros: 500 }, { threadId: "thr_a", title: "Chat thr_a", micros: 100 }]);
  const day2 = await byProject(ctx, { projectId: "prj_1", from: 11 * DAY, to: 12 * DAY });
  assert.equal(day2.totalMicros, 500, "the period");
  await assert.rejects(() => byProject({ ...ctx, authorize: () => ({ effect: "deny" }) as never }, { projectId: "prj_1" }), /cannot see/);
});

test("the ceiling of a step is the most it may write plus its prompt, and nothing only on a plan", async () => {
  const { costCeilingMicros } = await import("../turn-cost.ts");
  const key = { kind: "api_key", driver: "anthropic", provider: "anthropic" };
  assert.equal(costCeilingMicros("claude-opus-5-5", 1000, key), 20_000);
  assert.equal(costCeilingMicros("claude-opus-5-5", 1000, key, 500), 22_000);
  assert.equal(costCeilingMicros("claude-opus-5-5", 1000, { ...key, kind: "subscription" }), 0);
});

test("a charge with a provider id records once, however often it is sent", async () => {
  forgetProjects();
  const ctx = inProjects(harness({ principal: HOST }).ctx, { thr_a: "prj_1" });
  const send = (key?: string) => recordToolCost(ctx, { tool: "twilio", costMicros: 8_300, threadId: "thr_a", ...(key ? { key } : {}) });
  assert.deepEqual(await send("SM1"), { recorded: true });
  assert.deepEqual(await send("SM1"), { recorded: false });
  assert.deepEqual(await send("SM2"), { recorded: true });
  assert.deepEqual(await send(), { recorded: true }, "a charge with no id is always a row");
  assert.equal((await byProject(ctx, { projectId: "prj_1" })).totalMicros, 24_900);
  await assert.rejects(() => send(" "), /provider's own id/);
});

test("a chat the asker cannot read, and a charge in no chat, are one other total with no id and no title", async () => {
  forgetProjects();
  const h = harness({ principal: HOST });
  const ctx = inProjects(h.ctx, { thr_a: "prj_1", thr_secret: "prj_1" });
  await recordToolCost(ctx, { tool: "resend", costMicros: 100, threadId: "thr_a" });
  await recordToolCost(ctx, { tool: "resend", costMicros: 250, threadId: "thr_secret" });
  const r = await byProject(ctx, { projectId: "prj_1" });
  assert.deepEqual(r.byThread, [{ threadId: "thr_a", title: "Chat thr_a", micros: 100 }]);
  assert.equal(r.otherMicros, 250);
  assert.equal(r.totalMicros, 350);
});

test("a plan that falls back to a key labels the key's money as the key, at the step it was spent", async () => {
  forgetProjects();
  const h = harness();
  const ctx = inProjects(h.ctx, { thr_a: "prj_1" });
  const id = await turnIn(h, "thr_a", { kind: "subscription", provider: "anthropic" });
  await recordUsage(asServer(ctx), { turnId: id, tokensIn: 10, tokensOut: 5, costMicros: 900 });
  const read = (): { tool: string; cost_micros: number } => h.ctx.db.all("SELECT tool, cost_micros FROM engine_usage WHERE turn_id = ?", id)[0] as { tool: string; cost_micros: number };
  assert.deepEqual([read().tool, read().cost_micros], ["plan:anthropic", 0]);
  turnRows.get(id)!.info = { account: { ref: "#K", driver: "api", kind: "api_key", provider: "anthropic" } };
  await recordUsage(asServer(ctx), { turnId: id, tokensIn: 10, tokensOut: 5, costMicros: 900 });
  assert.deepEqual([read().tool, read().cost_micros], ["model:anthropic", 900]);
  turnRows.get(id)!.info = { account: { ref: "#P", driver: "api", kind: "subscription", provider: "anthropic" } };
  await recordUsage(asServer(ctx), { turnId: id, tokensIn: 10, tokensOut: 5, costMicros: 900 });
  assert.deepEqual([read().tool, read().cost_micros], ["model:anthropic", 900], "a plan step adds nothing and does not relabel the key's money");
});

test("a charge is refused from an agent and from an agent nesting through a generic capability; a connector's own call is let in", async () => {
  forgetProjects();
  const base = harness().ctx;
  const agent = { kind: "agent" as const, id: "agt_intake" };
  const asAgent = (over: Partial<EngineCtx>): EngineCtx => ({ ...inProjects(base, {}), principal: agent, ...over });
  const call = (c: EngineCtx): Promise<unknown> => recordToolCost(c, { tool: "resend", costMicros: 5 });
  await assert.rejects(() => call(asAgent({ depth: 0 })), /for the server/);
  await assert.rejects(() => call(asAgent({ depth: 2, callerCap: "records.update" })), /for the server/);
  await assert.rejects(() => call(asAgent({ depth: 2 })), /for the server/);
  await assert.rejects(() => call(asAgent({ depth: 1, callerCap: "resend.send_email", forwarded: true })), /for the server/);
  assert.deepEqual(await call(asAgent({ depth: 1, callerCap: "resend.send_email" })), { recorded: true });
});

test("a cost that was not reported keeps a row with no amount, counted by tool, and adds to no total", async () => {
  forgetProjects();
  const ctx = inProjects(harness({ principal: HOST }).ctx, { thr_a: "prj_1" });
  assert.deepEqual(await recordToolCost(ctx, { tool: "apify", unknown: true, threadId: "thr_a" }), { recorded: true });
  assert.deepEqual(await recordToolCost(ctx, { tool: "apify", unknown: true, threadId: "thr_a", key: "run_1" }), { recorded: true });
  assert.deepEqual(await recordToolCost(ctx, { tool: "apify", unknown: true, threadId: "thr_a", key: "run_1" }), { recorded: false }, "the same run is one row");
  await recordToolCost(ctx, { tool: "resend", costMicros: 900, threadId: "thr_a" });
  const r = await byProject(ctx, { projectId: "prj_1" });
  assert.equal(r.totalMicros, 900, "an unknown cost adds nothing");
  assert.deepEqual(r.byTool, [{ tool: "resend", micros: 900 }]);
  assert.deepEqual(r.unknownCount, [{ tool: "apify", count: 2 }]);
  await assert.rejects(() => recordToolCost(ctx, { tool: "apify", unknown: true, costMicros: 5 }), /no amount/);
  await assert.rejects(() => recordToolCost(ctx, { tool: "apify" }), /whole number/);
});

test("each step is its own row at settle, the turn-end total is not added again, and the steps sum to the old single figure", async () => {
  forgetProjects();
  const h = harness();
  const ctx = inProjects({ ...h.ctx, principal: HOST }, { thr_a: "prj_1" });
  const id = await turnIn(h, "thr_a", { kind: "api_key", provider: "anthropic" });
  const step = (stepId: string, costMicros: number) => recordUsage(asServer(ctx), { turnId: id, stepId, projectId: "prj_1", tokensIn: 100, tokensOut: 10, costMicros });
  await step("s1", 1_000);
  await step("s2", 2_000);
  await step("s3", 3_000);
  await step("s2", 2_000); // a retried settle
  await recordUsage(asServer(ctx), { turnId: id, tokensIn: 300, tokensOut: 30, costMicros: 6_000 }); // the turn-end total
  const steps = h.ctx.db.all("SELECT step_id, cost_micros, project_id FROM engine_step_usage WHERE turn_id = ? ORDER BY step_id", id) as Array<{ step_id: string; cost_micros: number; project_id: string }>;
  assert.deepEqual(steps.map((r) => [r.step_id, r.cost_micros, r.project_id]), [["s1", 1000, "prj_1"], ["s2", 2000, "prj_1"], ["s3", 3000, "prj_1"]]);
  const total = h.ctx.db.all("SELECT SUM(cost_micros) AS c, SUM(tokens_in) AS i FROM engine_usage WHERE turn_id = ?", id)[0] as { c: number; i: number };
  assert.deepEqual([total.c, total.i], [6_000, 300], "the turn's figure is the sum of its steps, the same as the single figure it replaces");
  assert.equal((await byProject(ctx, { projectId: "prj_1" })).totalMicros, 6_000);
});

test("a turn with no step rows is still recorded by its turn-end total", async () => {
  forgetProjects();
  const h = harness();
  const ctx = inProjects(h.ctx, { thr_a: "prj_1" });
  const id = await turnIn(h, "thr_a", { kind: "api_key", provider: "anthropic" });
  await recordUsage(asServer(ctx), { turnId: id, tokensIn: 300, tokensOut: 30, costMicros: 6_000 });
  assert.equal((await byProject(ctx, { projectId: "prj_1" })).totalMicros, 6_000);
});

test("the budget ports: used counts keys and tools together, limit is the Space setting in dollars, charge is a row on the scope", async () => {
  forgetProjects();
  const { used, limit, charge, periodStart } = await import("../budget-ports.ts");
  const h = harness({ principal: HOST });
  const ctx = inProjects(h.ctx, { thr_a: "prj_1" });
  await recordToolCost(ctx, { tool: "resend", costMicros: 900, threadId: "thr_a" });
  assert.equal(charge(ctx, "project:prj_1", 4_000, "hold_expired").recorded, true);
  assert.equal(charge(ctx, "space", 100, "hold_expired").recorded, true);
  assert.equal(used(ctx, "project:prj_1", 0), 4_900);
  assert.equal(used(ctx, "space", 0), 5_000, "a project's spend is the Space's too");
  assert.equal(used(ctx, "space", periodStart(ctx.now()) + 1e12), 0);
  const set = (v: unknown): EngineCtx => ({ ...ctx, call: async (cap) => (cap === "settings.get" ? { row: { value: v } } : null) });
  const broken: EngineCtx = { ...ctx, call: async () => { throw new Error("settings down"); } };
  await assert.rejects(() => limit(broken, "space"), /settings down/, "a setting that cannot be read fails closed, never no budget");
  await assert.rejects(() => limit({ ...ctx, call: async () => ({}) }, "space"), /cannot be read/);
  assert.equal(await limit(set(50), "space"), 50_000_000);
  assert.equal(await limit(set(0), "space"), null);
  assert.equal(await limit(set(50), "project:prj_1"), null);
});

test("only the server records usage, for the person the turn is paid by, never that person by hand; a step's id and project are the server's alone", async () => {
  forgetProjects();
  const h = harness();
  const id = await turnIn(h, "thr_a", { kind: "api_key", provider: "anthropic" });
  const as = (principal: EngineCtx["principal"]): EngineCtx => inProjects({ ...h.server, principal }, { thr_a: "prj_1" });
  const usage = { turnId: id, tokensIn: 10, tokensOut: 5, costMicros: 500 };
  const member = as({ kind: "person", id: "usr_mallory" });
  await assert.rejects(() => recordUsage(member, usage), /paid by/);
  await assert.rejects(() => recordUsage(member, { ...usage, stepId: "s1", projectId: "prj_9" }), /paid by/);
  const payer = as(DANA);
  await assert.rejects(() => recordUsage(payer, { ...usage, stepId: "s1" }), /server's to set/);
  await assert.rejects(() => recordUsage(payer, { ...usage, projectId: "prj_9" }), /server's to set/);
  await assert.rejects(() => recordUsage({ ...payer, origin: "user" }, usage), /Only the server/, "the payer by hand could write any cost");
  assert.equal(h.db.all("SELECT 1 AS x FROM engine_usage WHERE turn_id = ?", id).length, 0);
  assert.deepEqual(await recordUsage(payer, usage), {}, "the server, for the payer: the turn-end total");
  const turn2 = await turnIn(h, "thr_b", { kind: "api_key", provider: "anthropic" });
  assert.deepEqual(await recordUsage(as(HOST), { ...usage, turnId: turn2, stepId: "s1", projectId: "prj_1" }), {});
  assert.equal(h.ctx.db.all("SELECT project_id FROM engine_step_usage WHERE turn_id = ?", turn2).length, 1);
});

test("a hold's charge carries the person it was for, from the chat's latest turn", async () => {
  forgetProjects();
  const h = harness({ principal: HOST });
  const ctx = inProjects(h.ctx, { thr_a: "prj_1" });
  await turnIn(h, "thr_a", { kind: "api_key", provider: "anthropic" });
  assert.deepEqual(await spendChargeCap(ctx, { projectId: "prj_1", micros: 700, threadId: "thr_a" }), { recorded: true });
  assert.deepEqual(await spendChargeCap(ctx, { projectId: "prj_1", micros: 300, personId: "usr_noah" }), { recorded: true });
  const rows = h.ctx.db.all("SELECT person_id, cost_micros FROM engine_tool_cost WHERE tool = 'hold_expired' ORDER BY cost_micros DESC") as Array<{ person_id: string; cost_micros: number }>;
  assert.deepEqual(rows.map((r) => [r.person_id, r.cost_micros]), [["usr_dana", 700], ["usr_noah", 300]]);
});

test("by_space lists the projects the asker can see, drops zero rows, and leaves a project they cannot see out of the total and the list", async () => {
  forgetProjects();
  const h = harness({ principal: HOST });
  const named = (id: string): string => `Project ${id}`;
  const base = inProjects(h.ctx, { thr_a: "prj_1", thr_b: "prj_2" });
  const ctx: EngineCtx = {
    ...base,
    call: async (cap, input, as) => (cap === "projects.get" ? { project: { title: named(String((input as { projectId: string }).projectId)) } } : base.call!(cap, input, as)),
  };
  await recordToolCost(ctx, { tool: "resend", costMicros: 900, threadId: "thr_a" });
  await recordToolCost(ctx, { tool: "resend", costMicros: 4_000, threadId: "thr_b" });
  await recordToolCost(ctx, { tool: "apify", unknown: true, threadId: "thr_a" });
  await recordToolCost(ctx, { tool: "resend", costMicros: 70 });
  await recordToolCost(ctx, { tool: "resend", costMicros: 0, threadId: "thr_a" });
  const seesBoth = await bySpace({ ...ctx, authorize: () => ({ effect: "allow" }) as never }, {});
  assert.deepEqual(seesBoth.byProject, [{ projectId: "prj_2", name: "Project prj_2", micros: 4_000 }, { projectId: "prj_1", name: "Project prj_1", micros: 900 }]);
  const onlyOne = await bySpace({ ...ctx, authorize: (_a, r) => ({ effect: (r as { id: string }).id === "prj_2" ? "deny" : "allow" }) as never }, {});
  assert.deepEqual(onlyOne.byProject, [{ projectId: "prj_1", name: "Project prj_1", micros: 900 }]);
  assert.equal(onlyOne.totalMicros, 900 + onlyOne.noProjectMicros, "the hidden project is not in the total");
  assert.ok(onlyOne.totalMicros < seesBoth.totalMicros);
  assert.deepEqual(onlyOne.unknownCount, [{ tool: "apify", count: 1 }]);
});

test("with no dates the spend reads are this calendar month; dates still say otherwise", async () => {
  forgetProjects();
  const h = harness({ principal: HOST });
  const base = inProjects(h.ctx, { thr_a: "prj_1" });
  const ctx: EngineCtx = { ...base, call: async (cap, input, as) => (cap === "projects.get" ? { project: { title: "P1" } } : base.call!(cap, input, as)), authorize: () => ({ effect: "allow" }) as never };
  const DAY = 86_400_000;
  const mid = Date.UTC(2026, 11, 17);
  const at = (t: number): EngineCtx => ({ ...ctx, now: () => t });
  await recordToolCost(at(mid), { tool: "resend", costMicros: 900, threadId: "thr_a" });
  await recordToolCost(at(mid - 30 * DAY), { tool: "resend", costMicros: 4_000, threadId: "thr_a" });
  assert.equal((await byProject(at(mid), { projectId: "prj_1" })).totalMicros, 900, "this month only");
  assert.equal((await bySpace(at(mid), {})).totalMicros, 900);
  assert.equal((await byProject(at(mid), { projectId: "prj_1", from: 0 })).totalMicros, 4_900, "an explicit period wins");
  assert.equal((await bySpace(at(mid), { from: 0, to: mid })).totalMicros, 4_900);
  assert.equal((await bySpace(at(mid + 20 * DAY), {})).totalMicros, 0, "next month starts empty");
});

test("the latest turn of a chat is the one that started last, whatever the list order, so the card names the right agent", () => {
  const turns = [
    { id: "t2", agentId: "agt_b", asker: "usr_b", startedAt: 2_000 },
    { id: "t3", agentId: "agt_c", asker: "usr_c", startedAt: 3_000 },
    { id: "t1", agentId: "agt_a", asker: "usr_a", startedAt: 1_000 },
  ];
  assert.equal(latestTurn(turns)?.agentId, "agt_c", "listed in the middle, started last");
  assert.equal(latestTurn([{ id: "a", agentId: "x", asker: "u", startedAt: 5 }, { id: "b", agentId: "y", asker: "u", startedAt: 5 }])?.agentId, "y", "a tie goes to the later in the list");
  assert.equal(latestTurn([]), undefined);
});

test("this month is the Space's own month: a Phuket charge near midnight on 1 January belongs to January there, December in UTC", async () => {
  forgetProjects();
  const h = harness({ principal: HOST });
  const base = inProjects(h.ctx, { thr_a: "prj_1" });
  const withZone = (zone?: string): EngineCtx => ({
    ...base,
    call: async (cap, input, as) =>
      cap === "spaces.get" ? { space: zone ? { timezone: zone } : {} } : cap === "projects.get" ? { project: { title: "P1" } } : base.call!(cap, input, as),
    authorize: () => ({ effect: "allow" }) as never,
  });
  const at = (c: EngineCtx, t: number): EngineCtx => ({ ...c, now: () => t });
  const bangkok = withZone("Asia/Bangkok");
  // 31 Dec 16:00 UTC is 23:00 on 31 Dec in Bangkok; 31 Dec 20:00 UTC is 03:00 on 1 Jan there
  await recordToolCost(at(bangkok, Date.UTC(2026, 11, 31, 16)), { tool: "resend", costMicros: 4_000, threadId: "thr_a" });
  await recordToolCost(at(bangkok, Date.UTC(2026, 11, 31, 20)), { tool: "resend", costMicros: 900, threadId: "thr_a" });
  const jan15 = Date.UTC(2027, 0, 15);
  assert.equal((await byProject(at(bangkok, jan15), { projectId: "prj_1" })).totalMicros, 900, "January in Bangkok starts at 17:00 UTC on 31 Dec");
  assert.equal((await bySpace(at(bangkok, jan15), {})).totalMicros, 900);
  forgetZones();
  assert.equal((await byProject(at(withZone(), jan15), { projectId: "prj_1" })).totalMicros, 0, "no zone set: UTC, where both are December");
  forgetZones();
  assert.equal((await byProject(at(withZone("not/a/zone"), jan15), { projectId: "prj_1" })).totalMicros, 0, "a zone that is not one falls back to UTC");
  forgetZones();
  assert.deepEqual(monthIn(Date.UTC(2027, 0, 15), "Asia/Bangkok"), { from: Date.UTC(2026, 11, 31, 17), to: Date.UTC(2027, 0, 31, 17) - 1 });
  const { spendUsedCap } = await import("../handlers/budget.ts");
  assert.deepEqual(await spendUsedCap(at(bangkok, jan15), { scope: "space", atMs: jan15 }), { micros: 900 }, "the budget door counts the same month");
});

test("by_project names the project as the asker may read it, and gives no name when they cannot", async () => {
  forgetProjects();
  const h = harness({ principal: HOST });
  const base = inProjects(h.ctx, { thr_a: "prj_1" });
  const seen: Array<string | undefined> = [];
  const ctx: EngineCtx = {
    ...base,
    call: async (cap, input, as) => {
      if (cap !== "projects.get") return base.call!(cap, input, as);
      seen.push(as);
      if ((input as { projectId: string }).projectId === "prj_2") throw new Error("not yours");
      return { project: { title: "Hart intake" } };
    },
  };
  await recordToolCost(ctx, { tool: "resend", costMicros: 900, threadId: "thr_a" });
  const one = await byProject(ctx, { projectId: "prj_1" });
  assert.deepEqual([one.projectId, one.name, one.totalMicros], ["prj_1", "Hart intake", 900]);
  assert.deepEqual(seen, [HOST.id], "read as the asker");
  assert.equal((await byProject(ctx, { projectId: "prj_2" })).name, "");
});

test("raising from the ask card lifts the door: once for the month, or for good, in the Space's own month", async () => {
  forgetProjects();
  const { limit, asked } = await import("../budget-ports.ts");
  const { raiseLimit } = await import("../handlers/spend.ts");
  const h = harness({ principal: HOST });
  const setting = (zone?: string): EngineCtx => ({
    ...h.ctx,
    call: async (cap) => (cap === "settings.get" ? { row: { value: 10 } } : cap === "spaces.get" ? { space: zone ? { timezone: zone } : {} } : null),
  });
  const at = (c: EngineCtx, t: number): EngineCtx => ({ ...c, now: () => t });
  const bangkok = setting("Asia/Bangkok");
  const dec31late = Date.UTC(2026, 11, 31, 16); // 23:00 on 31 Dec in Bangkok
  const jan1early = Date.UTC(2026, 11, 31, 20); // 03:00 on 1 Jan in Bangkok
  assert.equal(await limit(at(bangkok, dec31late), "space"), 10_000_000, "the budget alone");
  // the card's Raise once carries the budget's own size, because the setting has no cap row to double
  await raiseLimit(at(bangkok, dec31late), { scope: "space", limit: "month", mode: "once", amountMicros: 10_000_000 });
  assert.equal(await limit(at(bangkok, dec31late), "space"), 20_000_000, "the next step is admitted: the limit is up by the raise");
  assert.equal(await limit(at(bangkok, jan1early), "space"), 10_000_000, "a raise for December is gone in January, in Bangkok's months");
  forgetProjects();
  assert.equal(await limit(at(setting(), jan1early), "space", jan1early), 20_000_000, "in UTC it is still December, so the raise still stands");
  // for good: the lasting cap, when more than the setting
  forgetProjects();
  await raiseLimit(at(bangkok, jan1early), { scope: "space", limit: "month", mode: "permanent", amountMicros: 50_000_000 });
  assert.equal(await limit(at(bangkok, jan1early), "space"), 50_000_000);
  assert.equal(await limit(at(bangkok, Date.UTC(2027, 1, 20)), "space"), 50_000_000, "and it lasts into the next month");
  // the ask card raises by the budget's size, and one card per month in the Space's zone
  const cards: string[] = [];
  const carding: EngineCtx = { ...bangkok, call: async (cap, input) => { if (cap === "tasks.create") { cards.push(JSON.stringify(input)); return { task: { id: "tsk_1" } }; } return (await bangkok.call!(cap, input)) as never; } };
  await asked(at(carding, dec31late), "space", { used: 10, cap: 10_000_000, at: dec31late, agentId: "agt_a", threadId: "thr_a", asker: "usr_dana" });
  assert.match(cards[0] ?? "", /"amountMicros":10000000/);
});

test("only a zone that is set is kept: a reader who sees none does not fix UTC for everyone, and a Space update clears it at once", async () => {
  forgetProjects();
  const { consumers } = await import("../impl.ts");
  const h = harness({ principal: HOST });
  const reading = (space: { timezone?: string } | null): EngineCtx => ({ ...h.ctx, call: async (cap) => (cap === "spaces.get" ? (space === null ? null : { space }) : null) });
  assert.equal(await spaceZone(reading({})), "UTC", "no zone set reads UTC");
  assert.equal(cachedZone(h.ctx), "UTC");
  assert.equal(await spaceZone(reading({ timezone: "Asia/Bangkok" })), "Asia/Bangkok", "the next reader is not stuck on the first one's UTC");
  assert.equal(await spaceZone(reading({})), "Asia/Bangkok", "a reader who sees none keeps the set zone");
  assert.equal(await spaceZone(reading(null)), "Asia/Bangkok", "so does one whose read fails");
  await consumers["engine.space_zone"]!.run(h.ctx as never, { payload: {} } as never);
  assert.equal(cachedZone(h.ctx), "UTC", "a change in Settings is read again at once");
  assert.equal(await spaceZone(reading({ timezone: "America/Los_Angeles" })), "America/Los_Angeles");
});

test("a Space with no budget set has the shipped default of $100 a month, a set value wins, and 0 is no budget", async () => {
  const { default: engine } = await import("../../../manifests/engine.ts");
  const decl = (engine as unknown as { settings: { key: string; default: unknown }[] }).settings.find((x) => x.key === "engine.space_budget");
  assert.equal(decl?.default, 100, "what settings.get answers for a Space (new or old) that never set it");
  const { limit } = await import("../budget-ports.ts");
  const withValue = (value: unknown) => ({ ...harness({ principal: HOST }).ctx, call: async () => ({ row: { value } }) }) as never;
  assert.equal(await limit(withValue(decl?.default), "space"), 100_000_000, "no setting: the default, $100");
  assert.equal(await limit(withValue(250), "space"), 250_000_000, "a set value wins");
  assert.equal(await limit(withValue(0), "space"), null, "0 is the owner's no budget");
});

test("the $100 default applies only when no person set a budget and none raised a lasting cap: a lower lasting cap binds, a raise still lifts, a set value wins", async () => {
  const { limit } = await import("../budget-ports.ts");
  const { spaceMonthCap } = await import("../handlers/spend.ts");
  const h = harness({ principal: HOST });
  const read = (source: string, value: number) => ({ ...h.ctx, call: async () => ({ row: { value, default: 100, source } }) }) as never;
  assert.equal(await limit(read("default", 100), "space"), 100_000_000, "no setting and no cap: $100");
  assert.equal(await limit(read("space", 250), "space"), 250_000_000, "a setting of $250 stops at $250");
  spaceMonthCap(h.ctx as never);
  h.ctx.db.run("INSERT OR REPLACE INTO engine_spend_caps (scope, scope_id, caps, updated_at) VALUES ('space', '', ?, 0)", JSON.stringify({ monthMicros: 40_000_000 }));
  assert.equal(await limit(read("default", 100), "space"), 40_000_000, "a lasting cap of $40 with no setting stops at $40, not at the default");
  assert.equal(await limit(read("space", 250), "space"), 250_000_000, "a setting above the lasting cap is the higher figure, as a raise is");
  assert.equal(await limit(read("space", 25), "space"), 40_000_000, "a raise for good (the lasting cap) still lifts a lower setting");
});

test("the reason written for the Space key's use names the budget as it is now: $100 until changed, no cap only at 0", async () => {
  const { readFileSync } = await import("node:fs");
  const all = readFileSync(new URL("../../../kernel/conformance/authority-decisions.json", import.meta.url), "utf8");
  const reason = all.split("\n").find((l) => l.trim().startsWith('"providers.space_key.use": "'))!;
  assert.match(reason, /\$100 a month until someone changes it; 0 is no cap/);
});

test("money spent in a chat that only names its project, or in a goal's own chat, is that project's", async () => {
  forgetProjects();
  const h = harness({ principal: HOST });
  const chats: Record<string, object> = {
    thr_main: { projectId: "prj_1" },
    thr_task: { projectId: "prj_1", scopeType: "task", scopeId: "tsk_1" },
    thr_goal: { scopeType: "goal", scopeId: "gol_1" },
    thr_scoped: { projectId: "prj_1", scopeType: "project", scopeId: "prj_2" },
  };
  const ctx: EngineCtx = {
    ...h.ctx,
    call: async (cap, input) => {
      const i = input as { threadId: string; goalId: string };
      if (cap === "threads.get") return { thread: chats[i.threadId] };
      if (cap === "goals.get") return { goal: { projectId: "prj_3" } };
      return {};
    },
  };
  const spends = async (threadId: string, costMicros: number): Promise<unknown> => recordToolCost(ctx, { tool: "resend", costMicros, threadId });
  await spends("thr_main", 1);
  await spends("thr_task", 20);
  await spends("thr_goal", 300);
  await spends("thr_scoped", 4_000);
  const total = async (projectId: string): Promise<number> => (await byProject(ctx, { projectId })).totalMicros;
  assert.deepEqual([await total("prj_1"), await total("prj_3"), await total("prj_2")], [21, 300, 4_000]);
});

test("by_space says when it is not all the Space's money", async () => {
  forgetProjects();
  const h = harness({ principal: HOST });
  const base = inProjects(h.ctx, { thr_a: "prj_1", thr_b: "prj_2" });
  const ctx: EngineCtx = { ...base, call: async (cap, input, as) => (cap === "projects.get" ? { project: { title: "P" } } : base.call!(cap, input, as)) };
  const as = (denied: string[]): EngineCtx => ({ ...ctx, authorize: (_a, r) => ({ effect: denied.includes((r as { type: string; id: string }).type) || denied.includes((r as { id: string }).id) ? "deny" : "allow" }) as never });
  await recordToolCost(ctx, { tool: "resend", costMicros: 900, threadId: "thr_a" });
  assert.equal((await bySpace(as([]), {})).whole, true);
  assert.equal((await bySpace(as(["prj_2"]), {})).whole, true, "the closed project has spent nothing");
  assert.equal((await bySpace(as(["space"]), {})).whole, false, "someone who does not manage AI spend sees only their own money outside projects");
  await recordToolCost(ctx, { tool: "apify", unknown: true, threadId: "thr_b" });
  await recordToolCost(ctx, { tool: "serp", unknown: true });
  const all = await bySpace(as([]), {});
  assert.deepEqual(all.unknownCount, [{ tool: "apify", count: 1 }, { tool: "serp", count: 1 }], "also of a project with nothing else, and of no project");
  assert.equal(all.byProject.length, 1, "a project with no known money is not a line");
  assert.equal((await bySpace(as(["prj_2"]), {})).whole, false);
});

test("a chat that gets its project later without a word, as an upgraded main chat does, counts there from its next cost on", async () => {
  forgetProjects();
  const of: Record<string, string> = {};
  const ctx = inProjects(harness({ principal: HOST }).ctx, of);
  await recordToolCost(ctx, { tool: "resend", costMicros: 100, threadId: "thr_a" });
  of.thr_a = "prj_1";
  await recordToolCost(ctx, { tool: "resend", costMicros: 900, threadId: "thr_a" });
  assert.equal((await byProject(ctx, { projectId: "prj_1" })).totalMicros, 900);
});

test("a chat that moves to another project takes its new costs with it, and the old ones stay", async () => {
  forgetProjects();
  const of: Record<string, string> = { thr_a: "prj_1" };
  const ctx = inProjects(harness({ principal: HOST }).ctx, of);
  await recordToolCost(ctx, { tool: "resend", costMicros: 100, threadId: "thr_a" });
  of.thr_a = "prj_2";
  await consumers["engine.thread_owner"].run(ctx, { payload: { threadId: "thr_a" } });
  await recordToolCost(ctx, { tool: "resend", costMicros: 900, threadId: "thr_a" });
  assert.equal((await byProject(ctx, { projectId: "prj_1" })).totalMicros, 100);
  assert.equal((await byProject(ctx, { projectId: "prj_2" })).totalMicros, 900);
});
