// Many deletes in one job: twenty go by themselves, then one question covers the rest of that job and nothing else.
import test from "node:test";
import assert from "node:assert/strict";
import { harness, inChatHarness, reasonOf } from "../fixtures/db.ts";
import type { Harness } from "../fixtures/db.ts";
import { alice, as, bob, bot, parkInput } from "../fixtures/seed.ts";
import { MANY } from "../handlers/many.ts";

const gate = { id: alice.id, kind: "person" as const, origin: "gate", depth: 0 };
interface Took {
  granted: boolean;
  spent?: string[];
}
const bin = (h: Harness, over: Record<string, unknown> = {}): Promise<Took> =>
  h.call(
    "gate.grants.take",
    {
      act: "delete",
      targets: [],
      bin: { person: alice.id, threadId: "thr_top", from: "thr_top", target: "records.delete:contact", ...over },
    },
    gate,
  );
async function fill(h: Harness, over: Record<string, unknown> = {}): Promise<void> {
  for (let i = 0; i < MANY; i++) assert.equal((await bin(h, over)).granted, true, `delete ${i + 1}`);
}
let n = 0;
const askRest = (h: Harness): Promise<{ holdId: string; taskId: string }> =>
  h.call(
    "gate.park",
    parkInput({
      capName: "records.delete",
      input: { type: "contact", recordId: `rec_${++n}` },
      act: "delete",
      decisionId: `dec_${n}`,
      threadId: "thr_top",
      rest: { person: alice.id, threadId: "thr_top" },
    }),
    gate,
  );
const refusal = (p: Promise<unknown>): Promise<unknown> => p.then(() => "went through", reasonOf);
const decide = (h: Harness, holdId: string, state: string, by: string = alice.id): void => {
  h.db.run("UPDATE gate_holds SET state = ?, decided_by = ? WHERE id = ?", state, by, holdId);
};
const says = (h: Harness, threadId: string, who: unknown = alice): Promise<unknown> =>
  h.call("gate.grants.ask", { threadId, messageId: `msg_${++n}`, asked: [] }, who as never);

test("twenty go, the next one asks, and a yes covers the rest of the job", async () => {
  const h = harness();
  await fill(h);
  assert.equal((await bin(h)).granted, false);
  const { holdId } = await askRest(h);
  assert.equal((await bin(h)).granted, false, "a question is not a yes");
  decide(h, holdId, "approved");
  for (let i = 0; i < MANY * 2; i++) assert.equal((await bin(h)).granted, true);
  assert.equal((await bin(h, { threadId: "thr_other", from: "thr_other" })).granted, true);
});

test("a yes is for one chat and one person, and only a person's yes counts", async () => {
  const h = harness();
  await fill(h);
  const { holdId } = await askRest(h);
  decide(h, holdId, "approved", bot.id);
  assert.equal((await bin(h)).granted, false, "an agent said yes");
  decide(h, holdId, "approved");
  const other = { threadId: "thr_other", from: "thr_other" };
  await fill(h, other);
  assert.equal((await bin(h, other)).granted, false, "another chat");
  await fill(h, { person: bob.id });
  assert.equal((await bin(h, { person: bob.id })).granted, false, "another person");
});

test("one question: a second one waits for it, and after a no there is none", async () => {
  const h = harness();
  await fill(h);
  const both = await Promise.allSettled([askRest(h), askRest(h)]);
  assert.deepEqual(both.map((r) => r.status).sort(), ["fulfilled", "rejected"], "two at once make one question");
  assert.equal(await refusal(askRest(h)), "asks_waiting");
  const made = both.find((r) => r.status === "fulfilled") as PromiseFulfilledResult<{ holdId: string }>;
  decide(h, made.value.holdId, "denied");
  assert.equal((await bin(h)).granted, false);
  assert.equal(await refusal(askRest(h)), "rest_refused");
  decide(h, made.value.holdId, "expired");
  assert.ok((await askRest(h)).holdId, "a question nobody answered may be asked again");
});

test("a delete that failed is not counted", async () => {
  const h = harness();
  await fill(h);
  const h2 = harness();
  for (let i = 0; i < MANY - 1; i++) await bin(h2);
  const { spent } = await bin(h2);
  assert.equal((await bin(h2)).granted, false);
  await h2.call("gate.grants.give_back", { ids: spent }, gate);
  assert.equal((await bin(h2)).granted, true);
});

test("the person's next message starts a new job; an agent, or somebody else, does not", async () => {
  const h = inChatHarness();
  await fill(h, { from: "thr_helper" });
  assert.equal((await bin(h)).granted, false, "a helper counts with the one who started it");
  await says(h, "thr_top", bob);
  assert.equal((await bin(h)).granted, false, "somebody else wrote");
  await assert.rejects(says(h, "thr_top", as(bot, { actingFor: alice.id })));
  await says(h, "thr_unrelated");
  assert.equal((await bin(h)).granted, false, "a message in another chat");
  await says(h, "thr_top");
  await fill(h);
  assert.equal((await bin(h)).granted, false);
});

test("a message in a helper's chat ends only what was deleted there", async () => {
  const h = inChatHarness();
  for (let i = 0; i < 15; i++) await bin(h);
  for (let i = 0; i < 5; i++) await bin(h, { from: "thr_helper" });
  await says(h, "thr_helper");
  for (let i = 0; i < 5; i++) assert.equal((await bin(h)).granted, true);
  assert.equal((await bin(h)).granted, false);
});

test("a job nobody writes in starts again after a day", async () => {
  const h = harness();
  await fill(h);
  h.advance(86_400_001);
  assert.equal((await bin(h)).granted, true);
});

test("the card says how many, what they were, and that they can be put back", async () => {
  const h = harness();
  h.callee("access.principals.get", () => ({ principal: { name: "Ada" } }));
  h.callee("schema.types.get", () => ({ type: { title: "Contact", plural: "Contacts" } }));
  const made: { title?: string; why?: string }[] = [];
  h.callee("tasks.create", (i: { title?: string; why?: string }) => {
    made.push(i);
    return { task: { id: "tsk_1" } };
  });
  for (let i = 0; i < 18; i++) await bin(h);
  await bin(h, { target: "files.delete" });
  await bin(h, { target: "files.delete" });
  await askRest(h);
  assert.equal(made[0]?.title, "Ada wants to delete the rest in this job. 20 so far: 18 Contacts, 2 files");
  assert.match(made[0]?.why ?? "", /without asking again.*put back from the Trash/);
});
