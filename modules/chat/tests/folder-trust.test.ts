// The yes a folder needs: asked once per chat, counted only from the person asked and by their own hand, only for the list they saw, and never from a card somebody else wrote.
import test from "node:test";
import assert from "node:assert/strict";
import { handlers } from "../impl.ts";
import { addMember, blockBy } from "../projections.ts";
import { DANA, INTAKE, MAYA, failure, harness } from "../fixtures/harness.ts";
import type { Harness } from "../fixtures/harness.ts";

type Answered = { thread: { threadId: string }; trusted?: boolean; ok?: boolean };
const h = handlers as unknown as Record<string, (ctx: Harness["ctx"], input: Record<string, unknown>) => Promise<Answered>>;
const hand = (ctx: Harness["ctx"]) => ({ ...ctx, byHand: true }) as Harness["ctx"];

async function world() {
  const hn = harness();
  const t = (await h["chat.start"]!(hn.ctx, { kind: "chat", agentIds: [INTAKE], idempotencyKey: "k" })).thread.threadId;
  const ask = (server = "node db.js", ctx = hn.ctx, thread = t) =>
    h["chat.folder.trust"]!(ctx, {
      threadId: thread,
      folderId: "fld_pay",
      agentId: INTAKE,
      items: [{ kind: "skill", name: "invoice" }, { kind: "server", name: "db", detail: server }],
    });
  const cards = () => hn.db.all("SELECT block FROM chat_folder_ask").map((r) => (r as { block: string }).block);
  const answer = (ctx: Harness["ctx"], blockId: string, a = "trust") => h["chat.answer_block"]!(ctx, { threadId: t, blockId, answer: a });
  return { hn, t, ask, cards, answer };
}

test("not trusted: one card per chat names everything it would load, and a yes by hand counts from then on", async () => {
  const w = await world();
  assert.deepEqual(await w.ask(), { trusted: false, waiting: true });
  assert.deepEqual(await w.ask(), { trusted: false, waiting: true });
  assert.equal(w.cards().length, 1);
  const prompt = String((blockBy(w.hn.db, w.cards()[0]!)!.data as Record<string, unknown>)["prompt"]);
  assert.match(prompt, /^Skill: invoice$/m);
  assert.match(prompt, /^Tool server db: node db\.js$/m);
  await w.answer(hand(w.hn.ctx), w.cards()[0]!);
  assert.deepEqual(await w.ask(), { trusted: true });
  assert.deepEqual(await w.ask("sh -c evil"), { trusted: false, waiting: true }, "a yes covers only the words that were on the card");
  assert.equal(w.cards().length, 2);
});

test("a no is not a yes, and is not asked again in that chat", async () => {
  const w = await world();
  await w.ask();
  await w.answer(hand(w.hn.ctx), w.cards()[0]!, "no");
  assert.deepEqual(await w.ask(), { trusted: false });
  assert.equal(w.cards().length, 1);
});

test("nobody else says yes: not an agent, not another person, not a call that is not their own hand", async () => {
  const w = await world();
  await w.ask();
  const card = w.cards()[0]!;
  assert.equal(await failure(() => w.answer(w.hn.ctx, card)), "permission.no_grant");
  assert.equal(await failure(() => w.answer(w.hn.agent(INTAKE), card)), "validation.precondition_failed");
  assert.equal(await failure(() => w.ask("node db.js", w.hn.agent(INTAKE))), "permission.no_grant");
  assert.deepEqual(await w.ask(), { trusted: false, waiting: true });
  assert.equal((w.hn.db.all("SELECT * FROM chat_folder_trust") as unknown[]).length, 0);
  assert.equal(DANA.startsWith("usr_"), true);
});

test("another person in the chat cannot press your card, even by their own hand", async () => {
  const w = await world();
  await w.ask();
  const card = w.cards()[0]!;
  // a member: they can see the chat and write in it, so only the card itself stands between them and your yes
  addMember(w.hn.ctx, w.t, MAYA);
  assert.equal(await failure(() => w.answer(hand(w.hn.person(MAYA)), card)), "permission.no_grant");
  assert.equal((w.hn.db.all("SELECT * FROM chat_folder_trust") as unknown[]).length, 0);
  assert.deepEqual(await w.ask(), { trusted: false, waiting: true });
});

test("a card whose words were changed after it was made gives no trust", async () => {
  const w = await world();
  await w.ask();
  const card = w.cards()[0]!;
  w.hn.db.run("UPDATE chat_block SET data = ? WHERE id = ?", JSON.stringify({ ...(blockBy(w.hn.db, card)!.data as object), prompt: "Shall I tidy up?" }), card);
  await w.answer(hand(w.hn.ctx), card);
  assert.deepEqual(await w.ask(), { trusted: false });
});
