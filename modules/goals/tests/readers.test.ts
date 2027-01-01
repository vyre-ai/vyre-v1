// Who a check-in on a goal with no project is counted as reaching: never fewer than who can read it.
import test from "node:test";
import assert from "node:assert/strict";
import { readers } from "../handlers/readers.ts";
import { ALINA, OWNER, labGoal, world } from "../fixtures/world.ts";

test("the owner, person helpers and whoever sits in the goal chat; the whole company when that is not known", async () => {
  const w = world({ count: 10 });
  const everyone = [OWNER, ALINA, "usr_admin", "usr_seated", "usr_other"];
  const make = async (more: Record<string, unknown>) => (await w.call("goals.create", labGoal({ helpers: [{ kind: "person", id: ALINA }], ...more }))).goal.id;
  const id = await make({});
  const inProject = await make({ projectId: "prj_mine" });
  const base = { db: w.db, everyone: () => everyone, readsChat: (people: readonly string[]) => people[0] === "usr_seated" };
  const ask = (more: object, goalId: string) => readers({ ...base, ...more } as never, { input: { goalId } });
  assert.deepEqual(await ask({}, id), [OWNER, ALINA, "usr_seated"]);
  assert.equal(await ask({}, inProject), null);
  assert.equal(await ask({ everyone: () => [ALINA] }, id), null, "the owner has left, so admins read it");
  assert.equal(await ask({ everyone: () => { throw new Error("reading"); } }, id), null);
  assert.equal(await ask({ readsChat: undefined }, id), null);
  assert.equal(await ask({}, "gol_none"), null);
});
