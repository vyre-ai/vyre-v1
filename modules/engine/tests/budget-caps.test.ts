// The budget door's four calls into the engine are system-only and read and write the same money the spend sheet shows.
import test from "node:test";
import assert from "node:assert/strict";
import { spendAskRaiseCap, spendChargeCap, spendLimitCap, spendUsedCap } from "../handlers/budget.ts";
import { recordToolCost, forgetProjects } from "../handlers/cost.ts";
import { harness } from "../fixtures/harness.ts";
import type { EngineCtx } from "../projections.ts";

const HOST = { kind: "service" as const, id: "svc_host" };
const inProject = (ctx: EngineCtx): EngineCtx => ({
  ...ctx,
  call: async (cap, input, as) => {
    if (cap !== "threads.get") return ctx.call!(cap, input, as);
    return { thread: { scopeType: "project", scopeId: "prj_1", title: "Chat" } };
  },
});

test("used, limit, charge and ask_raise answer the server and refuse a person and an agent", async () => {
  forgetProjects();
  const ctx = inProject(harness({ principal: HOST }).ctx);
  await recordToolCost(ctx, { tool: "resend", costMicros: 900, threadId: "thr_a" });
  assert.deepEqual(await spendChargeCap(ctx, { projectId: "prj_1", micros: 4_000 }), { recorded: true });
  assert.deepEqual(await spendChargeCap(ctx, { projectId: null, micros: 100 }), { recorded: true });
  assert.deepEqual(await spendChargeCap(ctx, { projectId: "prj_1", micros: 0 }), { recorded: false });
  const at = ctx.now();
  assert.deepEqual(await spendUsedCap(ctx, { scope: "project:prj_1", atMs: at }), { micros: 4_900 });
  assert.deepEqual(await spendUsedCap(ctx, { scope: "space", atMs: at }), { micros: 5_000 });
  assert.deepEqual(await spendUsedCap(ctx, { scope: "space", atMs: at + 40 * 86_400_000 }), { micros: 0 }, "another month");
  const withSetting = (v: unknown): EngineCtx => ({ ...ctx, call: async (cap) => (cap === "settings.get" ? { row: { value: v } } : null) });
  assert.deepEqual(await spendUsedCap(ctx, { scope: "project:prj_1", atMs: at, fromMs: at + 1 }), { micros: 0 }, "fromMs replaces the month: nothing since a later start");
  assert.deepEqual(await spendUsedCap(ctx, { scope: "project:prj_1", atMs: at + 40 * 86_400_000, fromMs: 0 }), { micros: 4_900 }, "lifetime, whatever month atMs is in");
  assert.deepEqual(await spendLimitCap(withSetting(0), { scope: "space", atMs: at }), { micros: null }, "a real none");
  assert.deepEqual(await spendLimitCap(withSetting(20), { scope: "space", atMs: at }), { micros: 20_000_000 });
  await assert.rejects(() => spendLimitCap(ctx, { scope: "space", atMs: at }), /unexpected capability|cannot be read/, "an unreadable setting is an error, not none");
  await assert.rejects(() => spendUsedCap(ctx, { scope: "everything", atMs: at }), /scope is space, project/);
  const person = harness().ctx;
  const agent = { ...harness().ctx, principal: { kind: "agent" as const, id: "agt_x" }, depth: 0 };
  for (const who of [person, agent]) {
    await assert.rejects(() => spendUsedCap(who, { scope: "space", atMs: at }), /for the server/);
    await assert.rejects(() => spendLimitCap(who, { scope: "space", atMs: at }), /for the server/);
    await assert.rejects(() => spendChargeCap(who, { projectId: null, micros: 5 }), /for the server/);
    await assert.rejects(() => spendAskRaiseCap(who, { scope: "space", limit: 1, used: 2 }), /for the server/);
  }
});

test("no nested call reaches the four spend calls: an automation step, a person or an agent at depth 1 is refused", async () => {
  const at = Date.now();
  const tenant = { kind: "service" as const, id: `svc_${"a".repeat(32)}` };
  const nested = (principal: EngineCtx["principal"], callerCap: string): EngineCtx => ({ ...harness().ctx, principal, depth: 1, callerCap });
  for (const who of [
    nested(tenant, "automations.run"),
    nested({ kind: "person", id: "usr_dana" }, "records.update"),
    nested({ kind: "agent", id: "agt_x" }, "tasks.create"),
    nested({ kind: "service", id: "svc_other" }, "runs.step"),
  ]) {
    await assert.rejects(() => spendUsedCap(who, { scope: "space", atMs: at }), /for the server/);
    await assert.rejects(() => spendLimitCap(who, { scope: "space", atMs: at }), /for the server/);
    await assert.rejects(() => spendChargeCap(who, { projectId: "prj_1", micros: 5 }), /for the server/);
    await assert.rejects(() => spendAskRaiseCap(who, { scope: "space", limit: 1, used: 2 }), /for the server/);
    await assert.rejects(() => recordToolCost(who, { tool: "resend", costMicros: 5 }), /for the server/);
  }
});
