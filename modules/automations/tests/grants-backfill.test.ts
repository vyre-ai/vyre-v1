// Automations saved before grants existed get their rows once. Where the writer of each step was kept, it decides: a person who only saved over an agent's step did not write it.
import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "../fixtures/db.ts";
import { alice, create, goodDefinition } from "../fixtures/seed.ts";
import { backfillGrants } from "../grants.ts";

type Set = { steps: { stepId: string; person: boolean }[] };
const send = { id: "letter", key: "send_email", input: { to: ["lee@acme.test"], subject: "Hi", body: "Hi" } };

async function backfilled(authors: unknown): Promise<Set["steps"]> {
  const sets: Set[] = [];
  const h = harness({ calls: { "gate.grants.set": (input: Set) => (sets.push(input), { grants: [] }) } });
  const definition = { ...goodDefinition(), nodes: [send] };
  await h.call("automations.create", create({ definition }), alice);
  h.db.run("UPDATE automations_versions SET by_who = ?, authors = ?", "usr_alice", authors === null ? null : JSON.stringify(authors));
  h.db.run("DELETE FROM automations_policy WHERE policy_key = ?", "automations.grants_backfilled");
  sets.length = 0;
  await h.consumer(alice, (ctx) => backfillGrants(ctx));
  assert.equal(sets.length, 1);
  return sets[0]!.steps;
}

test("a step an agent wrote and a person only saved is not the person's in the one-time rows", async () => {
  const [step] = await backfilled([{ stepId: "letter", by: "agt_dex", person: false }]);
  assert.equal(step!.person, false);
});

test("a step a person wrote, and one saved before writers were kept, are the person's", async () => {
  assert.equal((await backfilled([{ stepId: "letter", by: "usr_alice", person: true }]))[0]!.person, true);
  assert.equal((await backfilled(null))[0]!.person, true);
});
