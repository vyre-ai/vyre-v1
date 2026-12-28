// Vyre stops at every single step of a goal handler, starts again, reads the same event again, and the clock runs. What the owner is left with must be what they had without the stop.
import test from "node:test";
import assert from "node:assert/strict";
import { onTask, onTurn, sweep } from "../handlers/events.ts";
import { blockOf, getGoal, heldWake } from "../projections.ts";
import type { GoalsCtx } from "../projections.ts";
import { ALINA, LEAD, OWNER, host, labGoal, world, wakeOut } from "../fixtures/world.ts";
import type { World } from "../fixtures/world.ts";

interface Scene {
  w: World;
  id: string;
  threadId: string;
}
const pressed = { movedBy: { id: OWNER, kind: "person" } };
const PAUSED = /check-ins paused/;
const BUDGET = /^Budget used/;

async function start(spendMicros = 50_000): Promise<Scene> {
  const w = world({ count: 10 });
  const { goal } = await w.call("goals.create", labGoal({ projectId: "prj_lab8", budget: { spendMicros } }));
  const s = { w, id: String(goal.id), threadId: String(goal.threadId) };
  await claim(s);
  return s;
}
async function claim(s: Scene): Promise<void> {
  const { goalId, wakeId, attempt } = s.w.woken().at(-1)!.payload;
  await s.w.call("goals.wake_claim", { goalId, wakeId, attempt }, host);
}
const cards = (s: Scene, re: RegExp) => [...s.w.state.tasks.values()].filter((t) => re.test(t.title) && t.state !== "done" && t.state !== "canceled");

/** A context where step k never happens, nor anything after it. Writes kept together are one step: they are saved all or none. */
function dying(s: Scene, k: number, did: string[]): GoalsCtx {
  const c = s.w.ctx(host);
  let n = 0;
  let together = false;
  const step = (what: string): void => {
    if (together) return;
    if (n++ >= k) throw new Error("STOPPED");
    did.push(what);
  };
  return {
    ...c,
    db: {
      all: (sql, ...a) => c.db.all(sql, ...a),
      run: (sql, ...a) => {
        step(sql.slice(0, 60));
        return c.db.run(sql, ...a);
      },
      batch: (fn) => {
        step("together");
        together = true;
        try {
          return c.db.batch!(fn);
        } finally {
          together = false;
        }
      },
    },
    emit: (...a) => {
      step(`emit ${a[0]}`);
      return c.emit(...a);
    },
    call: async (cap, ...a) => {
      if (/\.(get|list|index|tree)$/.test(cap)) {
        if (n > k) throw new Error("STOPPED");
      } else step(`call ${cap}`);
      return c.call!(cap, ...a);
    },
  } as GoalsCtx;
}
/** The stop we made is expected; anything else is a fault. */
const onlyStop = (e: Error): void => {
  if (e.message !== "STOPPED") throw e;
};
async function everyStop(setup: () => Promise<Scene>, run: (ctx: GoalsCtx, s: Scene) => Promise<unknown>, look: (s: Scene) => unknown): Promise<unknown> {
  const whole = await setup();
  const steps: string[] = [];
  await run(dying(whole, Infinity, steps), whole);
  const good = look(whole);
  assert.ok(steps.length > 3, "there are steps to stop at");
  for (let k = 0; k < steps.length; k++) {
    const s = await setup();
    await run(dying(s, k, []), s).catch(onlyStop);
    await run(dying(s, Infinity, []), s);
    const at = `stopped before step ${k}: ${steps[k]}, after ${steps[k - 1] ?? "nothing"}`;
    assert.deepEqual(look(s), good, `at once, ${at}`);
    for (let i = 0; i < 10; i++) {
      s.w.tick(10 * 60_000);
      await sweep(s.w.ctx(host));
    }
    const later = look(s) as { open?: unknown };
    assert.deepEqual(later.open, (good as { open?: unknown }).open, `100 minutes later, ${at}`);
  }
  return good;
}
const failed = (code: string, turnId: string) => (ctx: GoalsCtx, s: Scene) =>
  onTurn(ctx, { name: "turn.failed", payload: { turnId, threadId: s.threadId, agentId: LEAD, code, ...wakeOut(ctx.db) } });
const looked = (s: Scene) => {
  const open = cards(s, PAUSED);
  const b = blockOf(s.w.db, s.id);
  return {
    open: open.map((t) => t.title),
    goalKnowsIt: open.length === 1 && b?.taskId === open[0]!.id,
    code: b?.code,
    held: heldWake(s.w.db, s.id) !== undefined,
    status: getGoal(s.w.db, s.id)!.status,
  };
};

test("the first pause: one question, wherever Vyre stops", async () => {
  const good = (await everyStop(() => start(), failed("engine.license", "t1"), looked)) as ReturnType<typeof looked>;
  assert.equal(good.open.length, 1);
  assert.equal(good.goalKnowsIt, true);
});

test("another reason stops the check-in: the old question goes and one new one comes, wherever Vyre stops", async () => {
  const good = (await everyStop(
    async () => {
      const s = await start();
      await failed("engine.license", "t1")(s.w.ctx(host), s);
      await s.w.call("goals.pause", { goalId: s.id });
      await s.w.call("goals.resume", { goalId: s.id });
      await claim(s);
      return s;
    },
    failed("engine.no_account", "t2"),
    looked,
  )) as ReturnType<typeof looked>;
  assert.equal(good.open.length, 1);
  assert.equal(good.code, "engine.no_account");
  assert.equal(good.goalKnowsIt, true);
});

test("Done was pressed and it fails again: one new question, wherever Vyre stops", async () => {
  const good = (await everyStop(
    async () => {
      const s = await start();
      await failed("engine.license", "t1")(s.w.ctx(host), s);
      const card = cards(s, PAUSED)[0]!;
      card.state = "done";
      await s.w.task("task.completed", card.id, pressed);
      await claim(s);
      return s;
    },
    failed("engine.license", "t2"),
    looked,
  )) as ReturnType<typeof looked>;
  assert.equal(good.open.length, 1);
  assert.equal(good.goalKnowsIt, true);
});

test("an answer uses up the budget: the money is counted once and the goal asks once, wherever Vyre stops", async () => {
  const good = await everyStop(
    () => start(1_000_000),
    (ctx, s) => onTurn(ctx, { name: "turn.completed", payload: { turnId: "t1", threadId: s.threadId, agentId: LEAD, costMicros: 2_500_000 } }),
    (s) => {
      const g = getGoal(s.w.db, s.id)!;
      const open = cards(s, BUDGET);
      return { open: open.map((t) => t.title), goalKnowsIt: open.length === 1 && g.budgetTaskId === open[0]!.id && g.pendingRaise?.cardTaskId === open[0]!.id, status: g.status, spent: g.spentMicros, turns: g.turns };
    },
  );
  assert.deepEqual({ ...(good as object), open: undefined }, { open: undefined, goalKnowsIt: true, status: "paused", spent: 2_500_000, turns: 1 });
});

test("an answer passes 80% of the budget: it is said once, wherever Vyre stops", async () => {
  const good = await everyStop(
    () => start(1_000_000),
    (ctx, s) => onTurn(ctx, { name: "turn.completed", payload: { turnId: "t1", threadId: s.threadId, agentId: LEAD, costMicros: 850_000 } }),
    (s) => {
      const g = getGoal(s.w.db, s.id)!;
      return { warned: g.budgetWarned, spent: g.spentMicros, events: s.w.named("goal.budget_warned").length };
    },
  );
  assert.deepEqual(good, { warned: true, spent: 850_000, events: 1 });
});

test("a question that was cut off while it was made is asked all the same", async () => {
  let cut = true;
  const s = await start();
  const c = s.w.ctx(host);
  const ctx = {
    ...c,
    call: async (cap: string, i: Record<string, unknown>) => {
      if (cap === "tasks.create" && cut && !String(i["idempotencyKey"]).endsWith(":again")) {
        throw Object.assign(new Error("This may already have gone through."), { body: { error: { details: { reason: "may_have_taken_effect" } } } });
      }
      return c.call!(cap, i);
    },
  } as GoalsCtx;
  await failed("engine.license", "t1")(ctx, s);
  cut = false;
  assert.equal(looked(s).open.length, 1);
  assert.equal(looked(s).goalKnowsIt, true);
});

test("a goal gets another owner while its check-ins are paused: the old question goes and the new owner is asked", async () => {
  const s = await start();
  await failed("engine.license", "t1")(s.w.ctx(host), s);
  assert.deepEqual(cards(s, PAUSED).map((t) => t.assigned?.["id"]), [OWNER]);
  await s.w.call("goals.update", { goalId: s.id, owner: ALINA });
  s.w.tick(60_000);
  await s.w.sweep();
  assert.deepEqual(cards(s, PAUSED).map((t) => t.assigned?.["id"]), [ALINA]);
  assert.equal(looked(s).goalKnowsIt, true);
});

test("a stuck goal gets another owner: the old question goes and the new owner is asked", async () => {
  const s = await start();
  const g = getGoal(s.w.db, s.id)!;
  const { stuck } = await import("../handlers/life.ts");
  const { saveGoal } = await import("../projections.ts");
  await stuck(s.w.ctx(host), g, "No agent can go on.", ["Give it another lead"]);
  saveGoal(s.w.ctx(host), g);
  assert.deepEqual(cards(s, /^Stuck/).map((t) => t.assigned?.["id"]), [OWNER]);
  await s.w.call("goals.update", { goalId: s.id, owner: ALINA });
  s.w.tick(60_000);
  await s.w.sweep();
  assert.deepEqual(cards(s, /^Stuck/).map((t) => t.assigned?.["id"]), [ALINA]);
});

test("Done is pressed on the paused question: the press is never lost, wherever Vyre stops", async () => {
  const setup = async (): Promise<{ s: Scene; card: string }> => {
    const s = await start();
    await claim(s);
    await s.w.turn("turn.failed", { turnId: "t1", threadId: s.threadId, agentId: LEAD, code: "engine.license" });
    const card = cards(s, /check-ins paused/)[0]!.id;
    s.w.state.tasks.get(card)!.state = "done";
    return { s, card };
  };
  const press = (ctx: GoalsCtx, card: string) => onTask(ctx, { name: "task.completed", payload: { taskId: card, movedBy: { id: OWNER, kind: "person" } } } as never);
  const steps: string[] = [];
  const whole = await setup();
  await press(dying(whole.s, Infinity, steps), whole.card);
  assert.ok(steps.length > 3, "there are steps to stop at");
  for (let k = 0; k < steps.length; k++) {
    const { s, card } = await setup();
    await press(dying(s, k, []), card).catch(onlyStop);
    await press(dying(s, Infinity, []), card); // the news is read again
    assert.equal(heldWake(s.w.db, s.id), undefined, `the check-in is asked for again, stopped before step ${k}: ${steps[k]}`);
  }
});
