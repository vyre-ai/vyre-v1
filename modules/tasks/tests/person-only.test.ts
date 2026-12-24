// A question only one person can answer (their paid key, their own sign-in, their goal's budget): nobody moves it, rewords it or says yes to it for them.
import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "../fixtures/db.ts";
import { askChecks } from "../impl.ts";
import { alice, newTask } from "../fixtures/seed.ts";

const MIA = { id: "usr_mia", kind: "person" as const };
const OTHER = { id: "usr_noah", kind: "person" as const };
const BOT = { id: "agt_bot", kind: "agent" as const, actingFor: MIA.id };
const reasonOf = (e: unknown): string | undefined => {
  const x = (e as { error?: { code?: string; details?: { reason?: string } } }).error;
  return x?.details?.reason ?? x?.code;
};

async function asked(sees: readonly string[] = []) {
  const h = harness({ authorize: (who) => sees.includes(who.id) });
  const { task } = await h.call(
    "tasks.create",
    newTask({ kind: "unblock", assigned: { kind: "person", id: MIA.id }, notes: { "person.only": "1" } }),
    OTHER, // made by the other one, who therefore has every ordinary right on it
  );
  const taskId = task.id as string;
  const read = async () => (await h.call("tasks.get", { taskId }, MIA)).task;
  const tried = async (cap: string, input: Record<string, unknown>, as: object): Promise<string> => {
    try {
      await h.call(cap, { taskId, ...input }, as as never);
      return "done";
    } catch (e) {
      return reasonOf(e) ?? String(e);
    }
  };
  return { h, taskId, read, tried };
}

const to = { kind: "person", id: OTHER.id };
for (const [cap, input, why] of [
  ["tasks.assign", { slot: "assigned", to }, "person_only"],
  ["tasks.delegate", { to }, "person_only"],
  ["tasks.escalate", { reason: "manual" }, "person_only"],
  ["tasks.update", { title: "Something harmless" }, "person_only"],
  ["tasks.update", { summary: "Something harmless" }, "person_only"],
  ["tasks.working_notes.set", { key: "person.only", value: "" }, "validation.field_locked"],
  ["tasks.working_notes.delete", { key: "person.only" }, "validation.field_locked"],
] as const)
  test(`a question for one person: ${cap} ${JSON.stringify(input)} is refused to everyone`, async () => {
    const { read, tried } = await asked();
    const before = await read();
    for (const who of [OTHER, MIA, BOT]) assert.equal(await tried(cap, { ...input }, who), why, who.id);
    assert.deepEqual(await read(), before);
  });

test("nobody else, and no agent in the person's name, puts it away or deletes it", async () => {
  for (const cap of ["tasks.archive", "tasks.delete"]) {
    const { read, tried } = await asked();
    const before = await read();
    for (const who of [OTHER, BOT]) assert.equal(await tried(cap, {}, who), "person_only", `${cap} ${who.id}`);
    assert.deepEqual(await read(), before);
    assert.equal(await tried(cap, {}, MIA), "done");
  }
});

test("only the person it was asked of says yes, by their own press", async () => {
  const { read, tried } = await asked();
  assert.match(await tried("tasks.transition", { to: "done" }, OTHER), /person_only|wrong_actor/);
  assert.equal(await tried("tasks.transition", { to: "done" }, BOT), "person_only");
  assert.notEqual((await read()).state, "done");
  assert.equal(await tried("tasks.transition", { to: "done" }, MIA), "done");
  assert.equal((await read()).state, "done");
});

test("the one who made it cannot cancel it, and neither can an agent in the person's name", async () => {
  const { read, tried } = await asked();
  for (const who of [OTHER, BOT]) assert.equal(await tried("tasks.transition", { to: "canceled", note: "no" }, who), "person_only", who.id);
  assert.notEqual((await read()).state, "canceled");
  assert.equal(await tried("tasks.transition", { to: "canceled", note: "not now" }, MIA), "done");
});

test("while the person asked is suspended, the maker and the owner of the Space may put it away, and nobody answers it", async () => {
  const OWNER = { id: "usr_olivia", kind: "person" as const };
  const ANN = { id: "usr_ann", kind: "person" as const };
  const OWNERS_BOT = { id: "agt_other", kind: "agent" as const, actingFor: OWNER.id };
  const REFUSED = /person_only|wrong_actor|not_found/;
  for (const status of ["active", "suspended", undefined])
    for (const [cap, back] of [["tasks.archive", "tasks.unarchive"], ["tasks.delete", "tasks.restore"]] as const)
      for (const who of [OTHER, OWNER]) {
        const { h, read, tried } = await asked([ANN.id, OWNER.id, OWNERS_BOT.id]);
        h.callee("spaces.get", () => ({ space: { owner: OWNER.id } }));
        h.callee("access.principals.get", () => {
          if (status === undefined) throw new Error("access is being re-checked");
          return { principal: { status } };
        });
        const label = `${cap} ${who.id} ${status}`;
        for (const no of [ANN, BOT, OWNERS_BOT]) assert.match(await tried(cap, {}, no), REFUSED, `${label} ${no.id}`);
        for (const to of ["done", "canceled"]) assert.match(await tried("tasks.transition", { to, note: "no" }, who), REFUSED, label);
        const got = await tried(cap, {}, who);
        if (status !== "suspended") assert.match(got, REFUSED, label);
        else {
          assert.equal(got, "done", label);
          assert.equal(await tried(back, {}, who), "done", label);
          assert.deepEqual((await read()).assigned, { kind: "person", id: MIA.id }, "it is still theirs");
        }
      }
});

test("the owner of the Space does not reach a suspended person's question they cannot see", async () => {
  const { h, tried } = await asked();
  h.callee("spaces.get", () => ({ space: { owner: "usr_olivia" } }));
  h.callee("access.principals.get", () => ({ principal: { status: "suspended" } }));
  for (const cap of ["tasks.archive", "tasks.delete"])
    assert.match(await tried(cap, {}, { id: "usr_olivia", kind: "person" }), /wrong_actor|not_found/, cap);
});

test("an agent that asks to put it away or delete it is refused before anybody is asked for a yes that could not work", async () => {
  const { h, taskId } = await asked([OTHER.id, BOT.id]);
  const { task: plain } = await h.call("tasks.create", newTask({ assigned: { kind: "person", id: MIA.id } }), MIA);
  const check = (cap: string, as: object, input: object): unknown => askChecks[cap]?.(h.ctxFor(cap, as as never), input as never);
  for (const cap of ["tasks.archive", "tasks.delete"]) {
    assert.throws(() => check(cap, BOT, { taskId }), (e) => reasonOf(e) === "person_only", cap);
    assert.doesNotThrow(() => check(cap, MIA, { taskId }), `${cap}: a person may still be allowed to`);
    assert.doesNotThrow(() => check(cap, OTHER, { taskId }), `${cap}: so may the one who made it, while the other is suspended`);
    assert.doesNotThrow(() => check(cap, BOT, { taskId: plain.id }), `${cap}: an ordinary task is asked about as before`);
  }
  assert.doesNotThrow(() => check("tasks.archive", BOT, { taskId, back: true }), "putting it back is another question");
  const hidden = await asked();
  const stranger = { id: "agt_stranger", kind: "agent" as const, actingFor: "usr_stranger" };
  assert.doesNotThrow(() => askChecks["tasks.delete"]?.(hidden.h.ctxFor("tasks.delete", stranger as never), { taskId: hidden.taskId } as never), "who can not see it is told nothing here");
});
