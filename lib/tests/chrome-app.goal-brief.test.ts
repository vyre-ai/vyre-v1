// goal.brief, the bridge operation behind the Chrome panel's Overview: one goal as the socket's own person sees it, read through the gateway with that person's session, read only.
import assert from "node:assert/strict";
import test from "node:test";
import { createChromeApp } from "../chrome-app.ts";

const GOAL = {
  id: "gol_1", title: "Book 10 demo calls", finish: { kind: "number", line: "Book 10 demo calls", target: 10 }, deadline: 2_000_000, owner: "usr_me", leadAgentId: "agt_mira", helpers: [{ kind: "agent", id: "agt_sage" }],
  budget: { spendMicros: 600_000_000 }, rhythm: { every: "day" }, zone: "UTC", permissions: [{ label: "Send email", granted: true, secret: "x" }], status: "active", progress: { value: 3, target: 10 }, spentMicros: 5, createdAt: 1_000_000,
  projectId: "prj_1", threadId: "thr_main", internalNote: "never leaves",
};
type Call = (cap: string, input: Record<string, unknown>, spaceId: string) => unknown;

function app(answer: Call, space = "spc_a") {
  const seen: string[] = [];
  const a = createChromeApp({
    sessions: () => [{ id: space, name: "Northwind", address: "https://n.test", token: "tok_abcdefgh" }],
    call: async (s, cap, input) => {
      seen.push(cap);
      return answer(cap, input, s.id);
    },
    push: () => undefined,
  });
  return { op: (input: Record<string, unknown>) => a.op("goal.brief", input), seen };
}
const notFound = (code: string) => Object.assign(new Error("no"), { code });
const base: Call = (cap, input) => {
  if (cap === "goals.get") return { goal: GOAL, tasks: [{ taskId: "tsk_1", title: "Write v3", state: "doing", blocked: false, assigned: { kind: "agent", id: "agt_mira" }, secretField: 1 }], waiting: [], activity: [{ at: 1, kind: "report", text: "Sent 38", by: "agt_mira", data: { hidden: 1 } }] };
  if (cap === "engine.spend.by_project")
    return { totalMicros: 150_000_000, byTool: [{ tool: "Instantly", micros: 96_000_000, secret: "x" }], byDay: [{ day: "2026-12-16", micros: 71_000_000, secret: "x" }], otherMicros: 5_000_000, byThread: [{ threadId: "thr_a", micros: 100_000_000 }, { threadId: "thr_b", micros: 30_000_000 }, { threadId: "thr_c", micros: 15_000_000 }] };
  if (cap === "threads.get") {
    if (input["threadId"] === "thr_b") throw notFound("validation.not_found");
    return { thread: { title: input["threadId"] === "thr_a" ? "Find clinics" : "Replies" } };
  }
  if (cap === "agents.list") return { agents: [{ agentId: "agt_mira", name: "Mira" }, { agentId: "agt_sage", name: "Sage" }] };
  if (cap === "identity.whoami") return { principal: { id: "usr_me" } };
  if (cap === "computers.list") return { computers: [] };
  throw new Error(`unexpected ${cap}`);
};

test("the owner sees the goal, the project's money and the names of the threads they can read; the rest of the money is one row, Other", async () => {
  const t = app(base);
  const out = (await t.op({ goalId: "gol_1" })) as any; // eslint-disable-line @typescript-eslint/no-explicit-any // standard-ok: reading a loose answer
  assert.equal(out.goal.title, "Book 10 demo calls");
  assert.equal(out.goal.leadAgentId, "agt_mira");
  assert.equal(out.names.agt_mira, "Mira");
  assert.equal(out.names.usr_me, "You");
  assert.equal(out.spend.totalMicros, 150_000_000);
  assert.deepEqual(out.spend.byThread, [{ threadId: "thr_a", name: "Find clinics", micros: 100_000_000 }, { threadId: "thr_c", name: "Replies", micros: 15_000_000 }, { threadId: "other", name: "Other", micros: 35_000_000 }]);
  assert.doesNotMatch(JSON.stringify(out), /thr_b/, "an unreadable thread is not named, not even by its id");
  assert.equal(out.tasks.length, 1);
});

test("only what the Overview needs leaves: no field the operation did not name", async () => {
  const out = (await app(base).op({ goalId: "gol_1" })) as any; // eslint-disable-line @typescript-eslint/no-explicit-any // standard-ok: reading a loose answer
  const text = JSON.stringify(out);
  for (const secret of ["internalNote", "never leaves", "secretField", "hidden", '"secret"']) assert.equal(text.includes(secret), false, secret);
  assert.deepEqual(out.goal.permissions, [{ label: "Send email" }]);
});

test("a goal this person cannot open, or that does not exist, is the same answer: not found", async () => {
  const words = async (answer: Call, goalId: string) => {
    try {
      await app(answer).op({ goalId });
      return "answered";
    } catch (e) {
      return `${(e as { code?: string }).code}: ${(e as Error).message}`;
    }
  };
  const same = "not_found: That goal does not exist.";
  assert.equal(await words(() => { throw notFound("validation.not_found"); }, "gol_9"), same, "no such goal");
  assert.equal(await words(() => { throw notFound("permission.no_grant"); }, "gol_1"), same, "a person who may not see it");
  assert.equal(await words(() => { throw notFound("permission.role_lacks_permission"); }, "gol_1"), same);
  assert.equal(await words(base, "not-an-id"), same, "a malformed id");
  assert.equal(await words(base, "gol_1/../x"), same);
});

test("a socket of another Space cannot read a goal of this one: the goal is not found there", async () => {
  const other: Call = (cap, input, space) => (space === "spc_a" ? base(cap, input, space) : (() => { throw notFound("validation.not_found"); })());
  assert.equal(((await app(other, "spc_a").op({ goalId: "gol_1" })) as any).goal.id, "gol_1"); // eslint-disable-line @typescript-eslint/no-explicit-any // standard-ok: reading a loose answer
  await assert.rejects(app(other, "spc_b").op({ goalId: "gol_1" }), (e: unknown) => (e as { code?: string }).code === "not_found");
});

test("it only reads, as the signed-in person, and another failure is not hidden as not found", async () => {
  const t = app(base);
  await t.op({ goalId: "gol_1" });
  const reads = new Set(["goals.get", "engine.spend.by_project", "threads.get", "agents.list", "identity.whoami", "computers.list"]);
  assert.ok(t.seen.every((c) => reads.has(c)), `only reads: ${t.seen.join(", ")}`);
  await assert.rejects(app(() => { throw notFound("internal.unexpected"); }).op({ goalId: "gol_1" }), (e: unknown) => (e as { code?: string }).code === "internal.unexpected");
});

test("the money is optional: no project, or the money cannot be read, still gives the goal", async () => {
  const noMoney: Call = (cap, input, space) => (cap === "engine.spend.by_project" ? (() => { throw new Error("down"); })() : base(cap, input, space));
  const out = (await app(noMoney).op({ goalId: "gol_1" })) as any; // eslint-disable-line @typescript-eslint/no-explicit-any // standard-ok: reading a loose answer
  assert.equal(out.spend, undefined);
  assert.equal(out.goal.spentMicros, 5);
});

test("the money rows are the named fields only, and the rows add up to the total (Other takes what no thread holds)", async () => {
  const out = (await app(base).op({ goalId: "gol_1" })) as any; // eslint-disable-line @typescript-eslint/no-explicit-any // standard-ok: reading a loose answer
  assert.deepEqual(out.spend.byTool, [{ tool: "Instantly", micros: 96_000_000 }]);
  assert.deepEqual(out.spend.byDay, [{ day: "2026-12-16", micros: 71_000_000 }]);
  const sum = out.spend.byThread.reduce((n: number, r: { micros: number }) => n + r.micros, 0);
  assert.equal(sum, 150_000_000, "the rows add up to the total: threads, the one thread this person cannot read, and the money no thread holds");
});
