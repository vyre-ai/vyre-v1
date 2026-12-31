// An agent that was shared by name and lost its person: who is asked, whose press counts, and that nothing opens before a yes. On a real server: host/tests/agent.left.behind.live.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { consumers, handlers, periodic } from "../impl.ts";
import type { AgentsCtx } from "../projections.ts";
import { DANA, MAYA, assertEventsConform, harness } from "../fixtures/harness.ts";
import type { Harness } from "../fixtures/harness.ts";

const OWNER = "usr_owner", SAM = "usr_sam", ADAM = "usr_adam";
const HOST = { kind: "service", id: "svc_host" } as unknown as Harness["ctx"]["principal"];
const by = (id: string) => ({ kind: "person", id });

async function setup() {
  const hn = harness();
  const create = handlers["agents.create"] as unknown as (c: Harness["ctx"], i: object) => Promise<{ agent: { agentId: string } }>;
  const id = (await create(hn.ctx, { name: "Diary", role: "Use me.", idempotencyKey: "c1" })).agent.agentId;
  const s = { owner: OWNER as string | null, people: [SAM, MAYA] as string[] | undefined, readers: [] as string[], broken: false, checking: false, moved: [] as string[], stands: "active" as string | undefined, onMove: () => {}, stopAt: undefined as RegExp | undefined };
  const stopping = (db: AgentsCtx["db"]): AgentsCtx["db"] => ({
    ...db,
    run: (sql, ...args) => {
      if (s.stopAt?.test(sql)) throw new Error("the server stopped");
      return db.run(sql, ...args);
    },
  });
  const ctx = (): AgentsCtx =>
    ({
      ...hn.as(HOST),
      db: stopping(hn.as(HOST).db),
      authorize: () => {
        if (s.checking) throw new Error("access is being checked");
      },
      left: {
        spaceOwner: () => s.owner,
        named: () => s.people,
        stands: () => s.stands,
        readsFiles: async (who: string) => s.readers.includes(who),
        move: async (_a: object, _from: string, to: string) => {
          if (s.broken) throw new Error("access is away");
          s.moved.push(to);
          s.onMove();
        },
      },
    }) as unknown as AgentsCtx;
  const state = () => hn.rows("SELECT * FROM agents_left_behind WHERE agentId = ?", id)[0];
  const agent = () => {
    const { ownerId, paused } = hn.rows("SELECT ownerId, paused FROM agents_agent WHERE id = ?", id)[0]!;
    return { ownerId, paused };
  };
  const items = () =>
    hn.world.calls.filter((c) => c.cap === "tasks.create").map((c) => c.input as { assigned: { id: string }; title: string; summary: string; notes: object; blocks?: Array<{ data: { options: Array<{ key: string }> } }> });
  const last = () => items().at(-1)!;
  const choices = () => last().blocks![0]!.data.options.map((o) => o.key);
  const press = (who: object, pick?: string, to = "done") => {
    hn.world.answer("tasks.get", () => ({ task: { workingNotes: pick ? { answer: JSON.stringify({ keys: [pick] }) } : {} } }));
    return consumers["agents.left_ask"].run(ctx(), { name: "task.transitioned", payload: { taskId: state()?.["taskId"], to, movedBy: who } });
  };
  const leave = () => consumers["agents.person_left"].run(ctx(), { payload: { personId: DANA } } as never);
  const pass = () => periodic["agents.left_behind"].run(ctx());
  hn.clear();
  return { s, hn, id, state, agent, items, last, choices, press, leave, pass };
}
const WAITS = { ownerId: DANA, paused: 1 };

test("the owner chooses, the person says yes, and only then it moves and works again", async () => {
  const t = await setup();
  await t.leave();
  assert.equal(t.last().assigned.id, OWNER);
  assert.deepEqual(t.last().notes, { "person.only": "1" });
  assert.deepEqual(t.choices(), [SAM, MAYA, "delete"]);
  await t.press(by(OWNER), SAM);
  assert.equal(t.last().assigned.id, SAM);
  assert.deepEqual([t.agent(), t.s.moved], [WAITS, []]);
  await t.press(by(SAM));
  assert.deepEqual([t.agent(), t.s.moved, t.state()], [{ ownerId: SAM, paused: 0 }, [SAM], undefined]);
  assert.deepEqual(assertEventsConform(t.hn), []);
});

test("nobody else's press counts, and nobody else can be chosen", async () => {
  const t = await setup();
  await t.leave();
  await t.press(by(ADAM), SAM);
  await t.press({ kind: "agent", id: "agt_x", actingFor: OWNER }, SAM);
  await t.press({ kind: "person", id: OWNER, actingFor: ADAM }, SAM);
  assert.equal(t.items().length, 1, "still the first question");
  for (const pick of [ADAM, OWNER, undefined]) {
    await t.press(by(OWNER), pick);
    assert.equal(t.last().assigned.id, OWNER, "asked again");
  }
  await t.press(by(OWNER), SAM);
  await t.press(by(OWNER));
  assert.deepEqual([t.agent(), t.s.moved], [WAITS, []], "the owner does not say yes for sam");
});

test("the press of a person who may no longer have it opens nothing", async () => {
  const t = await setup();
  await t.leave();
  await t.press(by(OWNER), SAM);
  t.s.people = [MAYA];
  await t.press(by(SAM));
  assert.deepEqual([t.agent(), t.s.moved], [WAITS, []]);
  assert.equal(t.last().assigned.id, OWNER);
  assert.deepEqual(t.choices(), [MAYA, "delete"]);
});

test("the question follows the owner of the Space, and a former owner's press does nothing", async () => {
  const t = await setup();
  await t.leave();
  t.s.owner = ADAM;
  await t.press(by(OWNER), SAM);
  assert.equal(t.last().assigned.id, ADAM);
  t.s.owner = OWNER;
  await t.pass();
  assert.equal(t.last().assigned.id, OWNER);
  const asked = t.items().length;
  await t.pass();
  assert.equal(t.items().length, asked, "nothing changed: nobody is asked twice");
});

test("while access is being checked nobody is asked, and nobody is taken off the list", async () => {
  const t = await setup();
  await t.leave();
  const asked = t.items().length;
  t.s.checking = true;
  t.s.people = [];
  await t.pass();
  assert.equal(t.items().length, asked);
});

test("an owner it was shared with takes it at once; one that could not move stays closed and is tried again", async () => {
  const t = await setup();
  t.s.people = [OWNER];
  await t.leave();
  t.s.broken = true;
  await t.press(by(OWNER), OWNER);
  assert.equal(t.agent().paused, 1, "it does not work before its access moved");
  t.s.broken = false;
  await t.pass();
  assert.deepEqual([t.agent(), t.s.moved, t.state()], [{ ownerId: OWNER, paused: 0 }, [OWNER], undefined]);
});

test("deleted on the owner's second word, left alone when the owner closes the question, never asked about when it was hers alone", async () => {
  const gone = await setup();
  await gone.leave();
  await gone.press(by(OWNER), "delete");
  const deleted = () => gone.hn.rows("SELECT deletedAt FROM agents_agent WHERE id = ?", gone.id)[0]!["deletedAt"] !== null;
  assert.deepEqual([deleted(), gone.last().title, gone.last().assigned.id], [false, "Delete Diary for good?", OWNER]);
  await gone.press(by(ADAM));
  await gone.pass();
  assert.equal(deleted(), false, "only the owner's own second press deletes it");
  await gone.press(by(OWNER), undefined, "canceled");
  assert.deepEqual([deleted(), gone.choices()], [false, [SAM, MAYA, "delete"]], "kept: the first question is back");
  await gone.press(by(OWNER), "delete");
  gone.s.owner = ADAM;
  await gone.press(by(OWNER));
  assert.deepEqual([deleted(), gone.last().assigned.id], [false, ADAM], "a former owner's second press does nothing");
  await gone.press(by(ADAM), "delete");
  await gone.press(by(ADAM));
  assert.equal(deleted(), true);

  const rest = await setup();
  await rest.leave();
  await rest.press(by(OWNER), undefined, "canceled");
  await rest.pass();
  assert.deepEqual([rest.agent(), rest.items().length], [WAITS, 1]);

  const alone = await setup();
  alone.s.people = undefined;
  await alone.leave();
  assert.deepEqual([alone.agent(), alone.items().length, alone.state()], [WAITS, 0, undefined]);
});

test("what changes is said as it is: somebody who reads its files already is not told that as new", async () => {
  const t = await setup();
  const all = /will then be able to see and change everything stored in this agent\./;
  const already = /can already use it and read its files\. .+ will then also be able to change them, and see everything else stored in it\./;
  t.s.readers = [SAM];
  await t.leave();
  assert.match(t.last().summary, all, "one of the two can not read them yet");
  t.s.people = [SAM];
  await t.pass();
  assert.match(t.last().summary, already);
  await t.press(by(OWNER), SAM);
  assert.match(t.last().summary, /You can already use it and read its files\./);
});

/** Sam said yes, and the server stopped before it was his: before or after the agent's own row was written. */
async function halfway(rowWritten: boolean) {
  const t = await setup();
  await t.leave();
  await t.press(by(OWNER), SAM);
  t.s.broken = true;
  await t.press(by(SAM));
  if (!rowWritten) t.hn.ctx.db.run("UPDATE agents_agent SET ownerId = ? WHERE id = ?", DANA, t.id);
  t.s.broken = false;
  return t;
}
const goes = (t: Awaited<ReturnType<typeof setup>>, stands: string, people: string[]) => Object.assign(t.s, { stands, people });

for (const rowWritten of [false, true])
  test(`a yes that stopped halfway (${rowWritten ? "after" : "before"} the row) is not finished for somebody who left since`, async () => {
    const t = await halfway(rowWritten);
    goes(t, "removed", [MAYA]);
    await t.pass();
    assert.equal(t.agent().paused, 1, "it does not work for somebody who is gone");
    assert.equal(t.last().assigned.id, OWNER);
    assert.deepEqual(t.choices(), [MAYA, "delete"]);
    const asked = t.items().length;
    await t.pass();
    assert.equal(t.items().length, asked, "asked once");
    goes(t, "active", [MAYA]);
    await t.press(by(OWNER), MAYA);
    await t.press(by(MAYA));
    assert.deepEqual([t.agent(), t.state()], [{ ownerId: MAYA, paused: 0 }, undefined], "and the next yes works");
  });

test("a yes that stopped halfway waits for somebody who is suspended, and is finished when they are back", async () => {
  const t = await halfway(true);
  const asked = t.items().length;
  goes(t, "suspended", [MAYA]);
  await t.pass();
  assert.deepEqual([t.agent().paused, t.items().length], [1, asked]);
  goes(t, "active", [SAM, MAYA]);
  await t.pass();
  assert.deepEqual([t.agent(), t.state()], [{ ownerId: SAM, paused: 0 }, undefined]);
});

test("somebody who leaves while it is being moved to them does not get a working agent", async () => {
  const t = await setup();
  await t.leave();
  await t.press(by(OWNER), SAM);
  t.s.onMove = () => void goes(t, "removed", [MAYA]);
  await t.press(by(SAM));
  assert.equal(t.agent().paused, 1);
  await t.pass();
  assert.deepEqual([t.agent().paused, t.last().assigned.id, t.choices()], [1, OWNER, [MAYA, "delete"]]);
});

for (const [what, write] of [["it is taken off the list", /^DELETE FROM agents_left_behind/], ["it works again", /SET paused = 0/]] as const)
  test(`a stop just before ${what} does not leave the agent paused for good`, async () => {
    const t = await setup();
    await t.leave();
    await t.press(by(OWNER), SAM);
    t.s.stopAt = write;
    await t.press(by(SAM));
    assert.equal(t.agent().paused, 1, "it did stop halfway");
    t.s.stopAt = undefined;
    await t.pass();
    assert.deepEqual([t.agent(), t.state()], [{ ownerId: SAM, paused: 0 }, undefined]);
  });

test("the question who takes over an agent says it repeats that agent's name, so a stranger's words in it keep their warning", async () => {
  const w = await setup();
  await w.leave();
  await w.pass();
  const { opts } = w.hn.world.calls.find((c) => c.cap === "tasks.create")!;
  assert.deepEqual(opts, { madeFrom: [w.id] });
});
