// A goal's questions to its owner: asked once, and after a hand-over asked of the new owner only, whenever Vyre stops. Most of these are the examiner's.
import test from "node:test";
import assert from "node:assert/strict";
import { sweep } from "../handlers/events.ts";
import { stuck } from "../handlers/life.ts";
import { update } from "../handlers/caps.ts";
import { blockOf, getGoal, saveGoal } from "../projections.ts";
import type { GoalsCtx } from "../projections.ts";
import { ALINA, LEAD, OWNER, host, labGoal, world } from "../fixtures/world.ts";
import type { World } from "../fixtures/world.ts";

async function start(budget: Record<string, number> = { spendMicros: 1_000_000 }) {
  const w: World = world({ count: 10 });
  const { goal } = await w.call("goals.create", labGoal({ projectId: "prj_lab8", budget }));
  const { goalId, wakeId, attempt } = w.woken().at(-1)!.payload;
  await w.call("goals.wake_claim", { goalId, wakeId, attempt }, host);
  return { w, id: String(goal.id), threadId: String(goal.threadId) };
}
type S = Awaited<ReturnType<typeof start>>;
const open = (s: S, re: RegExp) => [...s.w.state.tasks.values()].filter((t) => re.test(t.title) && t.state !== "done" && t.state !== "canceled");
const all = (s: S, re: RegExp) => [...s.w.state.tasks.values()].filter((t) => re.test(t.title));
const said = (s: S, re: RegExp) => s.w.state.posts.filter((p) => re.test(p.body)).length;
const turn = (s: S, id: string, costMicros: number) => s.w.turn("turn.completed", { turnId: id, threadId: s.threadId, agentId: LEAD, costMicros });

for (const [name, budget] of [["money", { spendMicros: 1_000_000 }], ["turns", { turns: 1 }]] as const)
  test(`late answers after the pause do not say it again (${name})`, async () => {
    const s = await start(budget);
    await turn(s, "t1", 1_200_000);
    assert.equal(getGoal(s.w.db, s.id)!.status, "paused");
    assert.equal(said(s, /^Paused: the budget is used/), 1);
    await turn(s, "t2", 10_000);
    await turn(s, "t3", 10_000);
    assert.equal(open(s, /^Budget used/).length, 1, "one open question");
    assert.equal(said(s, /^Paused: the budget is used/), 1, "said once");
  });

test("a stuck question the owner closed does not come back by itself", async () => {
  const s = await start();
  const g = getGoal(s.w.db, s.id)!;
  await stuck(s.w.ctx(host), g, "No agent can go on.", ["Give it another lead"]);
  saveGoal(s.w.ctx(host), g);
  const id = open(s, /^Stuck/)[0]!.id;
  s.w.state.tasks.get(id)!.state = "canceled";
  await s.w.task("task.transitioned", id, { to: "canceled", movedBy: { id: OWNER, kind: "person" } });
  for (let i = 0; i < 40; i++) {
    s.w.tick(10 * 60_000);
    await s.w.sweep();
  }
  assert.equal(all(s, /^Stuck/).length, 1);
});

function dying(s: S, k: number, did: string[]): GoalsCtx {
  const c = s.w.ctx({ id: OWNER, kind: "person" } as never);
  let n = 0, inside = false;
  const step = (what: string) => { if (inside) return; if (n++ >= k) throw new Error("STOPPED"); did.push(what); };
  return { ...c,
    db: { all: (q: string, ...a: unknown[]) => c.db.all(q, ...a), run: (q: string, ...a: unknown[]) => { step(q.slice(0, 50)); return c.db.run(q, ...a); },
      batch: (fn: () => never) => { step("together"); inside = true; try { return c.db.batch!(fn); } finally { inside = false; } } },
    emit: (...a: Parameters<typeof c.emit>) => { step(`emit ${a[0]}`); return c.emit(...a); },
    call: async (cap: string, ...a: [Record<string, unknown>]) => { if (!/\.(get|list|index|tree)$/.test(cap)) step(`call ${cap}`); return c.call!(cap, ...a); },
  } as GoalsCtx;
}
const scenes: Record<string, [RegExp, () => Promise<S>]> = {
  "paused check-ins": [/check-ins paused/, async () => { const s = await start(); await s.w.turn("turn.failed", { turnId: "t1", threadId: s.threadId, agentId: LEAD, code: "engine.license" }); return s; }],
  "used budget": [/^Budget used/, async () => { const s = await start(); await turn(s, "t1", 1_200_000); return s; }],
  "stuck": [/^Stuck/, async () => { const s = await start(); const g = getGoal(s.w.db, s.id)!; await stuck(s.w.ctx(host), g, "No agent can go on.", []); saveGoal(s.w.ctx(host), g); return s; }],
};
for (const [name, [re, setup]] of Object.entries(scenes))
  test(`handed over, stopped at every step: ${name}`, async () => {
    const steps: string[] = [];
    const wrong: string[] = [];
    const whole = await setup();
    await update(dying(whole, Infinity, steps), { goalId: whole.id, owner: ALINA });
    assert.equal(getGoal(whole.w.db, whole.id)!.owner, ALINA);
    for (let k = 0; k <= steps.length; k++) {
      const s = await setup();
      const did: string[] = [];
      await update(dying(s, k, did), { goalId: s.id, owner: ALINA }).catch((e: Error) => { if (e.message !== "STOPPED") throw e; });
      for (let i = 0; i < 10; i++) { s.w.tick(10 * 60_000); await sweep(s.w.ctx(host)); }
      const g = getGoal(s.w.db, s.id)!;
      const who = open(s, re).map((t) => t.assigned?.["id"]);
      const line = `stop before ${k}, after ${did.at(-1) ?? "nothing"}: owner ${g.owner}, open with ${JSON.stringify(who)}, block card ${blockOf(s.w.db, s.id)?.taskId ?? "-"}`;
      if (JSON.stringify(who) !== JSON.stringify([g.owner])) wrong.push(line);
    }
    assert.deepEqual(wrong, []);
  });

const pressed = { movedBy: { id: OWNER, kind: "person" } };
const later = async (s: S) => { for (let i = 0; i < 10; i++) { s.w.tick(10 * 60_000); await s.w.sweep(); } };

test("the new owner is asked although the old one said No", async () => {
  const s = await start();
  await turn(s, "t1", 1_200_000);
  const card = open(s, /^Budget used/)[0]!;
  card.state = "canceled";
  await s.w.task("task.transitioned", card.id, { to: "canceled", ...pressed });
  await later(s);
  assert.equal(open(s, /^Budget used/).length, 0, "a No is kept");
  await update(s.w.ctx({ id: OWNER, kind: "person" } as never), { goalId: s.id, owner: ALINA });
  await later(s);
  assert.deepEqual(open(s, /^Budget used/).map((t) => t.assigned?.["id"]), [ALINA]);
});

for (const to of ["done", "canceled"])
  test(`a question about used-up turns that the owner closed (${to}) does not come back by itself`, async () => {
    const s = await start({ turns: 1 });
    await turn(s, "t1", 10_000);
    const card = open(s, /^Budget used/)[0]!;
    card.state = to;
    await s.w.task("task.transitioned", card.id, { to, ...pressed });
    await later(s);
    assert.equal(all(s, /^Budget used/).length, 1);
  });

test("a budget that is raised but still too small asks again", async () => {
  const s = await start();
  await turn(s, "t1", 1_200_000);
  await update(s.w.ctx({ id: OWNER, kind: "person" } as never), { goalId: s.id, budget: { spendMicros: 1_100_000 } });
  await later(s);
  assert.equal(getGoal(s.w.db, s.id)!.status, "paused");
  assert.equal(open(s, /^Budget used/).length, 1);
});
