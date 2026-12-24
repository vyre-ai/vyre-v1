// "When this changes" (lib/when.ts): asked as the person it is for, told once, run by the host after a change and on a slow clock.
import assert from "node:assert/strict";
import { test } from "node:test";
import { collectHooks } from "../../host/src/daemon/consumers.ts";
import type { HookEvent } from "../../host/src/daemon/consumers.ts";
import { isKeptForRestart, keptForRestart } from "../../host/src/routes/errors.ts";
import { whenHooks } from "../when.ts";
import type { Answer, When } from "../when.ts";

interface Row {
  id: string;
  fired: string | null;
}
interface Ctx {
  log?: { warn(msg: string, attrs?: Record<string, unknown>): void };
}
function world(answers: Record<string, Answer | Answer[] | Error>, ids = Object.keys(answers), hearsUnseen = false) {
  const rows: Row[] = ids.map((id) => ({ id, fired: null }));
  const told: string[] = [];
  const state = { answers, broken: false };
  const when: When<Ctx, Row> = {
    on: ["task.completed"],
    everyMs: 60_000,
    open: () => rows.map((r) => ({ ...r })),
    id: (row) => row.id,
    // a copy each time, as a row read from a database is
    get: (_ctx, id) => { const r = rows.find((x) => x.id === id); return r && { ...r }; },
    read: async (_ctx, row) => {
      const a = state.answers[row.id]!;
      if (a instanceof Error) throw a;
      return a;
    },
    fired: (row) => row.fired,
    fire: async (_ctx, row, a) => {
      await Promise.resolve();
      if (state.broken) throw new Error("cannot tell now");
      told.push(`${row.id}:${a.key}`);
    },
    mark: (_ctx, row, key) => void (rows.find((x) => x.id === row.id)!.fired = key),
    ...(hearsUnseen ? { unseen: async (_ctx: Ctx, row: Row) => void told.push(`${row.id}:cannot see`) } : {}),
  };
  const made = whenHooks("m.watch", when);
  const hooks = collectHooks("m", made as unknown as Record<string, unknown>);
  const ctx = {} as never;
  return {
    rows,
    told,
    state,
    hooks,
    look: (row: Row): Promise<void> => made.look(ctx, row.id),
    change: (): unknown => hooks.consumers[0]!.run(ctx, { name: "task.completed" } as HookEvent),
    clock: (): unknown => hooks.periodic[0]!.run(ctx),
  };
}
const yes = (key: string): Answer => ({ state: "yes", key, says: key });

test("the host runs it after the named changes and on the clock", () => {
  const w = world({});
  assert.deepEqual(w.hooks.consumers.map((c) => [c.name, c.on]), [["m.watch", ["task.completed"]]]);
  assert.deepEqual(w.hooks.periodic.map((p) => [p.name, p.everyMs]), [["m.watch", 60_000]]);
});

test("one yes is told once, however often it is asked, and a change and the clock together tell it once", async () => {
  const w = world({ a: yes("done") });
  await Promise.all([w.change(), w.clock()]);
  await w.clock();
  assert.deepEqual(w.told, ["a:done"]);
  w.state.answers["a"] = yes("done again");
  await w.change();
  assert.deepEqual(w.told, ["a:done", "a:done again"]);
});

test("a no lets the same yes be told again", async () => {
  const w = world({ a: yes("over") });
  await w.clock();
  w.state.answers["a"] = { state: "no" };
  await w.clock();
  w.state.answers["a"] = yes("over");
  await w.clock();
  assert.deepEqual(w.told, ["a:over", "a:over"]);
});

test("a person who may not see it is told nothing, and it is not taken as a no", async () => {
  const w = world({ a: yes("over") });
  await w.clock();
  w.state.answers["a"] = { state: "unseen" };
  await w.clock();
  assert.equal(w.rows[0]!.fired, "over");
  const hidden = world({ a: { state: "unseen" } });
  await hidden.change();
  assert.deepEqual(hidden.told, []);
});

test("several answers are told in order", async () => {
  const w = world({ a: [yes("monday"), yes("tuesday")] });
  await w.clock();
  assert.deepEqual(w.told, ["a:monday", "a:tuesday"]);
});

test("a tell that fails is tried again after the same change", async () => {
  const w = world({ a: yes("done") });
  w.state.broken = true;
  await assert.rejects(async () => void (await w.change()), /cannot tell now/);
  w.state.broken = false;
  await w.change();
  assert.deepEqual(w.told, ["a:done"]);
});

test("one watch that cannot be read never stops the others", async () => {
  const w = world({ a: new Error("gone"), b: yes("done") });
  await w.clock();
  assert.deepEqual(w.told, ["b:done"]);
  await assert.rejects(async () => void (await w.change()), /gone/);
});

test("a new watch is looked at once, and what was already true is told", async () => {
  const w = world({ a: yes("done") });
  await w.look(w.rows[0]!);
  await w.change();
  assert.deepEqual(w.told, ["a:done"]);
});

test("a watch that asked to hear it is told once that its person can no longer see the thing", async () => {
  const w = world({ a: { state: "unseen" } }, ["a"], true);
  await w.clock();
  await w.change();
  assert.deepEqual(w.told, ["a:cannot see"]);
});

type Kept = { id: string; fired: string | null };
/** Watches kept as a database keeps them: every read is a new copy. */
function stored(read: () => Answer | Answer[], extra: Partial<When<Ctx, Kept>> = {}, ids = ["a"]) {
  const db = new Map<string, string | null>(ids.map((i) => [i, null]));
  const told: string[] = [];
  const names: string[] = [];
  const logged: string[] = [];
  const get = (id: string): Kept | undefined => (db.has(id) ? { id, fired: db.get(id) ?? null } : undefined);
  const made = whenHooks<Ctx, Kept>("m.w", {
    on: ["e"],
    everyMs: 1000,
    open: () => [...db.keys()].map((id) => get(id)!),
    id: (r) => r.id,
    get: (_c, id) => get(id),
    read: async () => read(),
    fired: (r) => r.fired,
    fire: async (_c, r, y, once) => void (told.push(`${r.id}:${y.key}`), names.push(once)),
    mark: (_c, r, k) => void db.set(r.id, k),
    ...extra,
  });
  const ctx: Ctx = { log: { warn: (m) => void logged.push(m) } };
  return { db, told, names, logged, made, ctx, clock: () => made.periodic["m.w"]!.run(ctx), change: () => made.consumers["m.w"]!.run(ctx, { name: "e" } as HookEvent) };
}
const settled = async (): Promise<void> => {
  for (let i = 0; i < 30; i++) await new Promise((r) => setImmediate(r));
};

test("a new watch looked at while a change is being handled acts once", async () => {
  const w = stored(() => yes("done"));
  await Promise.all([w.change(), w.made.look(w.ctx, "a")]);
  assert.deepEqual(w.told, ["a:done"]);
});

test("an action that makes a new watch and looks at it, or looks at itself, does not wait for itself", async () => {
  for (const id of ["b", "a"]) {
    const w: ReturnType<typeof stored> = stored(() => yes("done"), {
      fire: async (c, r) => {
        w.told.push(r.id);
        if (r.id !== "a" || w.told.length > 1) return;
        if (!w.db.has(id)) w.db.set(id, null);
        await w.made.look(c, id);
      },
    });
    let ended = false;
    void w.clock().then(() => (ended = true));
    await settled();
    assert.equal(ended, true, `looking at ${id}`);
    assert.deepEqual(w.told, id === "b" ? ["a", "b"] : ["a"]);
  }
});

test("periods that stay true are each acted on once", async () => {
  let answers = [yes("monday"), yes("tuesday")];
  const w = stored(() => answers);
  await w.clock();
  await w.clock();
  answers = [yes("monday"), yes("tuesday"), yes("wednesday")];
  await w.clock();
  assert.deepEqual(w.told, ["a:monday", "a:tuesday", "a:wednesday"]);
});

test("seen, hidden, seen again does not act twice on the same yes", async () => {
  let answer: Answer = yes("over");
  const hidden: string[] = [];
  const w = stored(() => answer, { unseen: async (_c, r) => void hidden.push(r.id) });
  await w.clock();
  answer = { state: "unseen" };
  await w.clock();
  await w.clock();
  answer = yes("over");
  await w.clock();
  assert.deepEqual(w.told, ["a:over"]);
  assert.deepEqual(hidden, ["a"]);
  assert.match(w.db.get("a")!, /^(?!unseen:).*over$/);
});

test("two watches with the same answer name hand different names to what they call", async () => {
  const w = stored(() => yes("today"), {}, ["a", "b"]);
  await w.clock();
  assert.equal(new Set(w.names).size, 2);
});

test("a stop of the server is thrown before an ordinary failure, and watches that cannot be listed are said", async () => {
  const stop = keptForRestart("trace");
  assert.equal(isKeptForRestart(stop), true);
  const w = stored(() => yes("done"), { fire: async (_c, r) => Promise.reject(r.id === "a" ? new Error("broken") : stop) }, ["a", "b"]);
  await assert.rejects(async () => void (await w.change()), (e) => e === stop);
  const gone = stored(() => yes("x"), { open: () => { throw new Error("db"); } });
  await gone.clock();
  assert.deepEqual(gone.logged, ["the watches could not be listed"]);
});

test("an action cannot announce by itself, so nothing is marked done whose announcement a later failure would throw away", async () => {
  const said: string[] = [];
  const w = stored(() => yes("done"), { fire: async (c) => (c as unknown as { emit(t: string): void }).emit("m.told") });
  const ctx = { ...w.ctx, emit: (t: string) => void said.push(t) } as Ctx;
  await assert.rejects(async () => void (await w.made.consumers["m.w"]!.run(ctx, { name: "e" } as HookEvent)), /calling an action/);
  assert.deepEqual(said, []);
  assert.equal(w.db.get("a"), null);
});

test("an old period that was acted on is not acted on again while a later one says no", async () => {
  const w = stored(() => [yes("monday"), { state: "no" }]);
  for (let i = 0; i < 4; i++) await w.clock();
  assert.deepEqual(w.told, ["a:monday"]);
});

test("two kinds of watches that look at each other from their actions do not hang", async () => {
  const a: ReturnType<typeof stored> = stored(() => yes("x"), { fire: async (c) => { await settled(); await b.made.look(c, "a"); } });
  const b: ReturnType<typeof stored> = stored(() => yes("x"), { fire: async (c) => { await settled(); await a.made.look(c, "a"); } });
  let ended = false;
  void Promise.all([a.change(), b.change()]).then(() => (ended = true));
  for (let i = 0; i < 6; i++) await settled();
  assert.equal(ended, true);
});

test("losing sight a second time is told under a new name", async () => {
  let answer: Answer = { state: "unseen" };
  const names: string[] = [];
  const w = stored(() => answer, { unseen: async (_c, _r, once) => void names.push(once) });
  await w.clock();
  for (const next of [{ state: "no" }, yes("over")] as Answer[]) {
    answer = next;
    await w.clock();
    answer = { state: "unseen" };
    await w.clock();
  }
  assert.equal(names.length, 3);
  assert.equal(new Set(names).size, 3);
});

test("a watch taken away while its question is being asked is not acted on", async () => {
  for (const answer of [yes("done"), { state: "unseen" } as Answer]) {
    const heard: string[] = [];
    const w: ReturnType<typeof stored> = stored(() => answer, {
      read: async () => {
        w.db.delete("a");
        return answer;
      },
      unseen: async () => void heard.push("unseen"),
    });
    await w.clock();
    assert.deepEqual([w.told, heard], [[], []]);
  }
});

test("with one period acted on and another hidden, the person is told at most once, not at every look", async () => {
  for (const [answers, expected] of [
    [[yes("monday"), { state: "unseen" }], 1],
    [[{ state: "unseen" }, yes("tuesday")], 0],
  ] as [Answer[], number][]) {
    const names: string[] = [];
    const w = stored(() => answers, { unseen: async (_c, _r, once) => void names.push(once) });
    for (let i = 0; i < 4; i++) await w.clock();
    assert.equal(names.length, expected);
    assert.equal(w.told.length, 1);
  }
});
