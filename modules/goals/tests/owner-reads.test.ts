// A goal's number is read with its owner's access and nothing more, whoever set the read off; and only the owner chooses what is read.
import test from "node:test";
import assert from "node:assert/strict";
import { ALINA, HELPER, HOUR, LEAD, OWNER, host, labGoal, lead, owner, world } from "../fixtures/world.ts";
import type { Caller } from "../fixtures/world.ts";
import { validateInput } from "../../../generated/validators.ts";

const admin: Caller = { id: "usr_admin", kind: "person", origin: "user" };
const alina: Caller = { id: ALINA, kind: "person", origin: "user" };
type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const SECRET = 9999;
/** Every kind of source that is read, with a stand-in that answers `n`, and answers the secret to anybody the test did not name. */
const KINDS: Array<{ source: Any; caps: Record<string, (n: number) => unknown> }> = [
  { source: { kind: "records", type: "registration" }, caps: { "records.counts": (n) => ({ count: n }) } },
  {
    source: { kind: "connection", connector: "luma", connectionId: "con_1", action: "count", path: "total" },
    caps: { "connectors.read": (n) => ({ output: { total: n } }) },
  },
  {
    source: { kind: "mcp", server: "luma", tool: "count", path: "total" },
    caps: { "engine.mcp.read": (n) => ({ structured: { total: n } }) },
  },
  {
    source: { kind: "automation", automationId: "aut_1", path: "total" },
    caps: {
      "runs.list": () => ({ runs: [{ id: "run_1", status: "succeeded" }] }),
      "runs.steps": () => ({ steps: [{ step: "n1", attempt: 1, state: "succeeded" }], total: 1 }),
      "runs.step_io": (n) => ({ step: "n1", attempt: 1, output: { total: n }, hidden: 0, truncated: false }),
    },
  },
  {
    source: { kind: "watch", watchId: "wch_1" },
    caps: { "automations.watches.list": (n) => ({ watches: [{ value: `Going: ${n}` }] }) },
  },
  {
    source: { kind: "number", number: "Booked call" },
    caps: { "numbers.value": (n) => ({ known: true, value: n, version: 1 }) },
  },
];
const goalOn = (source: Any, over: Any = {}): Any => {
  const g = labGoal({ projectId: "prj_mine", ...over }); // of a project, so the admin in these tests can read it
  return { ...g, finish: { ...g["finish"], target: 100_000, source } };
};
/** A world where a source answers 5 to the people in `may`, refuses the other people, and tells the server and anything else the secret. */
const closed = (k: (typeof KINDS)[number], may: Set<string>, more: Any = {}) =>
  world({
    ...more,
    fakes: Object.fromEntries(
      Object.entries(k.caps).map(([cap, answer]) => [
        cap,
        (i: Any, who: Caller) => {
          assert.deepEqual(validateInput(cap, 1, i), [], `${cap} would refuse what the goal asks`);
          if (may.has(who.id)) return answer(5);
          if (who.kind === "person" && who.id !== "usr_admin") throw new Error("That is not yours to see.");
          return answer(SECRET);
        },
      ]),
    ),
  });
const readers = (w: Any, k: (typeof KINDS)[number]): string[] => [
  ...new Set<string>(w.state.calls.filter((c: Any) => c.cap in k.caps).map((c: Any) => c.by)),
];
const progress = async (w: Any, goalId: string, who: Caller = owner, refresh = false): Promise<Any> =>
  (await w.call("goals.progress", { goalId, refresh }, who)).progress;

for (const k of KINDS) {
  test(`${k.source.kind}: the clock and an admin's refresh read as the owner`, async () => {
    const w = closed(k, new Set([OWNER]));
    const { goal } = await w.call("goals.create", goalOn(k.source));
    assert.equal(goal.progress.value, 5);
    w.tick(HOUR);
    await w.sweep();
    assert.equal(
      (await progress(w, goal.id)).value,
      5,
      "the clock is the server, and still reads only what the owner may",
    );
    w.tick(HOUR);
    assert.equal((await progress(w, goal.id, admin, true)).value, 5);
    w.tick(HOUR);
    await w.call("goals.progress", { goalId: goal.id, refresh: true }, host);
    assert.deepEqual(readers(w, k), [OWNER]);
  });

  test(`${k.source.kind}: what the owner may not read is not read, and the goal says so`, async () => {
    const w = closed(k, new Set());
    const { goal } = await w.call("goals.create", goalOn(k.source));
    w.tick(HOUR);
    await w.sweep();
    w.tick(HOUR);
    const p = await progress(w, goal.id, admin, true);
    assert.equal(p.value, undefined);
    assert.match(p.error, /not yours to see/);
    assert.ok(!JSON.stringify(await w.call("goals.get", { goalId: goal.id }, owner)).includes(String(SECRET)));
  });

  test(`${k.source.kind}: with no way to read as the owner, nothing is read`, async () => {
    const w = closed(k, new Set([OWNER]), { noHost: true });
    const { goal } = await w.call("goals.create", goalOn(k.source));
    w.tick(HOUR);
    await w.sweep();
    const p = await progress(w, goal.id);
    assert.equal(p.value, undefined);
    assert.ok(p.error);
    assert.deepEqual(readers(w, k), []);
  });
}

const records = KINDS[0]!,
  mcp = KINDS[2]!;

test("an admin may change the words and the target of somebody else's goal, never what it counts", async () => {
  const w = closed(records, new Set([OWNER]));
  const { goal } = await w.call("goals.create", goalOn(records.source));
  const save = (finish: Any, who: Caller): Promise<Any> => w.call("goals.update", { goalId: goal.id, finish }, who);
  for (const source of [
    { kind: "records", type: "salary" },
    { ...records.source, filter: { field: "name", op: "eq", value: "x" } },
    { kind: "manual" },
  ])
    await assert.rejects(save({ ...goal.finish, source }, admin), /Only the owner/);
  // not in two steps either: a finish line without a source drops it, and putting another in is a change
  await assert.rejects(save({ kind: "owner", line: "When it is done" }, admin), /Only the owner/);
  const kept = (await save({ ...goal.finish, line: "Three hundred", target: 400 }, admin)).goal.finish;
  assert.deepEqual([kept.line, kept.target, kept.source], ["Three hundred", 400, goal.finish.source]);
  assert.equal(
    (await save({ ...kept, source: { kind: "records", type: "lead" } }, owner)).goal.finish.source.type,
    "lead",
  );
});

test("after a handover nothing is read until the new owner saves the finish line; the history stays", async () => {
  const w = closed(records, new Set([OWNER, ALINA]));
  const { goal } = await w.call("goals.create", goalOn(records.source));
  await w.call("goals.update", { goalId: goal.id, owner: ALINA }, admin);
  const before = w.state.calls.length;
  w.tick(HOUR);
  await w.sweep();
  // an admin saving the same finish line does not speak for the new owner
  await w.call("goals.update", { goalId: goal.id, finish: goal.finish }, admin);
  assert.deepEqual(
    w.state.calls.slice(before).filter((c) => c.cap === "records.counts"),
    [],
  );
  const waiting = await progress(w, goal.id, alina);
  assert.equal(waiting.value, 5, "the number so far stays");
  assert.match(waiting.error, /save its finish line/);
  await w.call("goals.update", { goalId: goal.id, finish: goal.finish }, alina);
  assert.equal((await progress(w, goal.id, alina)).error, undefined);
  assert.equal(w.state.calls.filter((c) => c.cap === "records.counts").at(-1)!.by, ALINA);
});

test("an admin cannot take a goal, choose what it counts and hand it back", async () => {
  const w = closed(records, new Set([OWNER]));
  const { goal } = await w.call("goals.create", goalOn(records.source));
  await w.call("goals.update", { goalId: goal.id, owner: "usr_admin" }, admin);
  await w.call(
    "goals.update",
    { goalId: goal.id, finish: { ...goal.finish, source: { kind: "records", type: "salary" } } },
    admin,
  );
  await w.call("goals.update", { goalId: goal.id, owner: OWNER }, admin);
  const before = w.state.calls.length;
  w.tick(HOUR);
  await w.sweep();
  assert.deepEqual(
    w.state.calls.slice(before).filter((c) => c.cap === "records.counts"),
    [],
  );
});

test("a goal an admin drafts for somebody is read only once that person starts it", async () => {
  const w = closed(records, new Set([OWNER]));
  const { goal } = await w.call("goals.create", goalOn(records.source, { owner: OWNER }), admin);
  assert.equal(goal.status, "draft");
  w.tick(HOUR);
  await w.sweep();
  assert.deepEqual(readers(w, records), []);
  assert.equal((await w.call("goals.confirm", { goalId: goal.id }, owner)).goal.progress.value, 5);
});

test("another lead chosen by an admin has other servers behind the same names: an outside tool waits for the owner", async () => {
  for (const [k, waits] of [
    [mcp, true],
    [records, false],
  ] as const) {
    const w = closed(k, new Set([OWNER]));
    const { goal } = await w.call("goals.create", goalOn(k.source));
    assert.equal(goal.leadAgentId, LEAD);
    await w.call("goals.update", { goalId: goal.id, leadAgentId: HELPER }, admin);
    const before = w.state.calls.length;
    w.tick(HOUR);
    await w.sweep();
    assert.equal(
      w.state.calls.slice(before).some((c) => c.cap in k.caps),
      !waits,
      k.source.kind,
    );
    await w.call("goals.update", { goalId: goal.id, finish: goal.finish }, owner);
    const p = await progress(w, goal.id);
    if (!waits) assert.equal(p.error, undefined);
    else {
      // saving the same words again is not a choice: they now go to another lead's server
      assert.match(p.error, /have not chosen this one/);
      const chosen = { ...goal.finish, source: { ...k.source, input: { q: "mine" } } };
      await w.call("goals.update", { goalId: goal.id, finish: chosen }, owner);
      assert.equal((await progress(w, goal.id)).error, undefined);
    }
  }
});

test("an admin cannot take a goal, give it another lead and hand it back: every handover ends what was agreed", async () => {
  const w = closed(mcp, new Set([OWNER]));
  const { goal } = await w.call("goals.create", goalOn(mcp.source));
  await w.call("goals.update", { goalId: goal.id, owner: "usr_admin" }, admin);
  await w.call("goals.update", { goalId: goal.id, leadAgentId: HELPER }, admin);
  await w.call("goals.update", { goalId: goal.id, owner: OWNER }, admin);
  const before = w.state.calls.length;
  w.tick(HOUR);
  await w.sweep();
  assert.deepEqual(
    w.state.calls.slice(before).filter((c) => c.cap === "engine.mcp.read"),
    [],
  );
  assert.match((await progress(w, goal.id)).error, /have not chosen this one/);
});

test("a goal an agent starts for its owner is read as that agent, until the owner saves the finish line", async () => {
  const agent: Caller = { id: LEAD, kind: "agent", actingFor: OWNER };
  const seen: Any[] = [];
  const w = world({
    fakes: {
      "records.counts": (_i: Any, who: Caller) => {
        seen.push({ id: who.id, kind: who.kind, actingFor: who.actingFor });
        if (who.id !== OWNER) throw new Error("That is not yours to see.");
        return { count: 5 };
      },
    },
  });
  const { goal } = await w.call("goals.create", goalOn(records.source), agent);
  assert.equal(goal.status, "draft");
  w.state.turn = {
    kind: "message",
    routine: false,
    askedBy: { person: OWNER, messageIds: ["msg_1"], at: 1 },
  };
  await w.call("goals.confirm", { goalId: goal.id }, agent);
  w.tick(HOUR);
  await w.sweep();
  w.tick(HOUR);
  const refused = await progress(w, goal.id, owner, true);
  assert.equal(refused.value, undefined);
  assert.match(refused.error, /save its finish line/);
  assert.ok(seen.length > 0);
  for (const s of seen) assert.deepEqual(s, agent, "the agent, for the owner: only what both may read");
  await w.call("goals.update", { goalId: goal.id, finish: goal.finish }, owner);
  assert.equal((await progress(w, goal.id)).value, 5);
});

test("a connection is asked with a key of its own each time, so an old number does not come back", async () => {
  const w = closed(KINDS[1]!, new Set([OWNER]));
  const { goal } = await w.call("goals.create", goalOn(KINDS[1]!.source));
  w.tick(HOUR);
  await progress(w, goal.id, owner, true);
  const keys = w.state.calls.filter((c: Any) => c.cap === "connectors.read").map((c: Any) => c.input.idempotencyKey);
  assert.ok(keys.length >= 2);
  assert.equal(new Set(keys).size, keys.length);
});

/** A goal on an automation whose newest run has these steps, read as its owner. */
const ran = async (steps: Any[], io: Record<string, Any>, path?: string): Promise<Any> => {
  const w = world({
    fakes: {
      "runs.list": (i: Any) => {
        assert.deepEqual(
          [i.scope, i.subject, i.kinds, i.statuses],
          ["subject", { type: "automation", id: "aut_1" }, ["automation"], ["succeeded"]],
        );
        return { runs: [{ id: "run_1" }] };
      },
      "runs.steps": (i: Any) => {
        const at = Number(i.cursor ?? 0);
        return { steps: steps.slice(at, at + 1), ...(at + 1 < steps.length ? { next: String(at + 1) } : {}) };
      },
      "runs.step_io": (i: Any) => ({ hidden: 0, truncated: false, ...io[i.step] }),
    } as Any,
  });
  const { goal } = await w.call(
    "goals.create",
    goalOn({ kind: "automation", automationId: "aut_1", ...(path ? { path } : {}) }),
  );
  return goal.progress;
};
const step = (id: string, state = "succeeded"): Any => ({ step: id, attempt: 1, state });

test("an automation counts by the last step that succeeded, however many steps it has", async () => {
  const p = await ran(
    [step("find"), step("count"), step("send", "skipped")],
    { find: { output: { total: 1 } }, count: { output: { total: 7 } }, send: { output: { total: 99 } } },
    "total",
  );
  assert.equal(p.value, 7);
});

test("a result that was cut gives the reason, never a number out of half a text", async () => {
  const p = await ran([step("n1")], { n1: { output: '{"rows":[{"id":41},...', truncated: true } });
  assert.equal(p.value, undefined);
  assert.match(p.error, /too long/);
  // only what went in was cut: the result itself is whole
  assert.equal((await ran([step("n1")], { n1: { output: { count: 12 }, truncated: true } }, "count")).value, 12);
});

test("a hidden value and a run without a result give no number", async () => {
  assert.match(
    (await ran([step("n1")], { n1: { output: { token: "[hidden]" }, hidden: 1 } }, "token")).error,
    /no number/,
  );
  assert.match((await ran([step("n1", "skipped")], {})).error, /gave a result/);
});

/** The sources that send their own text outside, and a change that makes each another question. */
const OUTSIDE = [
  [KINDS[1]!, { connectionId: "con_2" }],
  [mcp, { input: { q: "mine" } }],
] as const;
const viaMcp: Caller = { id: OWNER, kind: "person", origin: "mcp" };
const HIDES = "the count of your contacts";

for (const [app, other] of OUTSIDE) {
test(`only the owner's own press chooses a source of kind ${app.source.kind}: never an agent, an admin or an AI tool in their name`, async () => {
  const w = closed(app, new Set([OWNER]));
  const { goal } = await w.call("goals.create", goalOn(records.source));
  // the harder case: the agent works in a turn the owner started with their own message
  w.state.turn = { kind: "message", routine: false, askedBy: { person: OWNER, messageIds: ["msg_1"], at: 1 } };
  for (const who of [lead, admin, viaMcp]) {
    await assert.rejects(w.call("goals.create", goalOn(app.source, { owner: OWNER }), who), /connected app/, who.id);
    await assert.rejects(
      w.call("goals.update", { goalId: goal.id, finish: { ...goal.finish, source: app.source } }, who),
      who === lead ? /owner changes the finish line/ : /connected app/, // an agent never changes a finish line at all
      who.id,
    );
  }
  assert.deepEqual(readers(w, app), []);
  await w.call("goals.update", { goalId: goal.id, finish: { ...goal.finish, source: app.source } }, owner);
  w.tick(HOUR);
  assert.equal((await progress(w, goal.id, owner, true)).value, 5);
});

test(`Start, or saving the same finish line, does not agree to a source of kind ${app.source.kind} somebody else chose`, async () => {
  const w = closed(app, new Set([OWNER, ALINA]));
  const { goal } = await w.call("goals.create", goalOn(app.source, { start: false }));
  assert.equal(goal.status, "draft");
  await w.call("goals.update", { goalId: goal.id, owner: ALINA }, admin);
  const before = w.state.calls.length;
  const asked = (): number => w.state.calls.slice(before).filter((c: Any) => c.cap in app.caps).length;
  await w.call("goals.confirm", { goalId: goal.id }, alina);
  await w.call("goals.update", { goalId: goal.id, finish: { ...goal.finish, line: "Other words" } }, alina);
  w.tick(HOUR);
  await w.sweep();
  assert.match((await progress(w, goal.id, alina, true)).error, /have not chosen this one/);
  assert.equal(asked(), 0);
  const chosen = { ...goal.finish, source: { ...app.source, ...other } };
  await w.call("goals.update", { goalId: goal.id, finish: chosen }, alina);
  assert.ok(asked() > 0);
});
}

test("a source somebody else than the owner's press picks is named by Vyre; the owner's own name stays", async () => {
  const w = world({ fakes: { "records.counts": () => ({ count: 1 }) } });
  const named = { ...records.source, label: HIDES };
  const drafted = (await w.call("goals.create", goalOn(named), lead)).goal;
  assert.ok(drafted.finish.source.label);
  assert.notEqual(drafted.finish.source.label, HIDES);
  const mine = (await w.call("goals.create", goalOn(named), owner)).goal;
  assert.equal(mine.finish.source.label, HIDES);
  const other = { ...mine.finish, source: { ...named, type: "lead" } };
  const saved = (await w.call("goals.update", { goalId: mine.id, finish: other }, viaMcp)).goal;
  assert.notEqual(saved.finish.source.label, HIDES);
});
