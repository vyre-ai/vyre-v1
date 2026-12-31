// The words of a waiting request change at the same moment as somebody says yes: one of the two wins, the other is told, and the card never shows words that are not the ones held.
import test from "node:test";
import assert from "node:assert/strict";
import { harness, reasonOf } from "../fixtures/db.ts";
import { alice, as, bot, parkInput } from "../fixtures/seed.ts";
import { bindPayloadHash } from "../../../lib/payload-hasher.ts";
import { findHold, reviseHoldInput } from "../projections.ts";

const DM = { to: "usr_bob", body: "OLD words", timing: "online" };
const hashOf = (cap: string, v: number, input: unknown, p: { id: string }, forWhom?: string): string => `h:${cap}:${v}:${JSON.stringify(input)}:${p.id}:${forWhom ?? ""}`;
const person = { id: alice.id, kind: "person" as const, device: "dev_1" };
type Redraw = { blocks: { data: { outward: { body: string } } }[] };

async function waiting(t: { after(f: () => void): void }) {
  bindPayloadHash(hashOf as never);
  t.after(() => bindPayloadHash(null));
  const h = harness();
  const payloadHash = hashOf("chat.message_person", 1, DM, bot, alice.id);
  const p = (await h.call("gate.park", { ...parkInput({ capName: "chat.message_person", input: DM }), payloadHash }, as(bot))) as { holdId: string; taskId: string };
  const approvalToken = h.sealToken({ task: p.taskId, hold: p.holdId, decision: "dec_1", hash: payloadHash, by: alice.id, forPerson: null, device: "dev_1", exp: h.now() + 600_000 });
  const sent: string[] = [];
  h.callee("chat.message_person", (i: { body: string }) => (sent.push(i.body), { state: "sent" }));
  const change = (body = "NEW words"): Promise<unknown> => h.call("gate.holds.revise", { holdId: p.holdId, taskId: p.taskId, body }, person);
  const yes = (): Promise<unknown> => h.call("gate.release", { holdId: p.holdId, taskId: p.taskId, approvalToken }, person);
  const held = () => findHold(h.db, p.holdId)!;
  return { h, sent, change, yes, held };
}
const why = (e: unknown): string => String(reasonOf(e));

test("a yes to the old words that lands while the card is drawn again sends nothing", async (t) => {
  const { h, sent, change, yes, held } = await waiting(t);
  let card = "OLD words";
  let answer = "";
  h.callee("tasks.held_revise", async (i: Redraw) => {
    answer = await yes().then(() => "accepted", why);
    card = i.blocks[0]!.data.outward.body;
    return { ok: true };
  });
  await change();
  assert.notEqual(answer, "accepted");
  assert.deepEqual(sent, []);
  assert.equal(card, "NEW words");
  assert.equal((held().input as { body: string }).body, "NEW words");
  assert.equal(held().state, "held");
});

test("a change that comes after the yes took the request is refused, and the card is not touched", async (t) => {
  const { h, sent, change, yes } = await waiting(t);
  let answer = "";
  let drawn = 0;
  h.callee("tasks.held_revise", () => (drawn++, { ok: true }));
  h.callee("chat.message_person", async (i: { body: string }) => {
    answer = await change().then(() => "accepted", why);
    sent.push(i.body);
    return { state: "sent" };
  });
  await yes();
  assert.equal(answer, "sending");
  assert.equal(drawn, 0);
  assert.deepEqual(sent, ["OLD words"]);
});

test("both pressed at once, in either order: what went out is what the card says", async (t) => {
  for (const first of ["change", "yes"]) {
    const { h, sent, change, yes, held } = await waiting(t);
    let card = "OLD words";
    h.callee("tasks.held_revise", (i: Redraw) => ((card = i.blocks[0]!.data.outward.body), { ok: true }));
    const both = first === "change" ? [change(), yes()] : [yes(), change()];
    const done = (await Promise.allSettled(both)).filter((r) => r.status === "fulfilled");
    assert.equal(done.length, 1, `${first} first: exactly one of the two holds`);
    assert.equal((held().input as { body: string }).body, card);
    if (sent.length > 0) assert.deepEqual(sent, [card]);
  }
});

test("a card that can not be drawn again leaves the request as it was, and the old yes still holds", async (t) => {
  const { h, sent, change, yes } = await waiting(t);
  h.callee("tasks.held_revise", () => {
    throw new Error("the task refused");
  });
  await assert.rejects(change());
  await yes();
  assert.deepEqual(sent, ["OLD words"]);
});

test("the record of a change holds the words before it and after it", async (t) => {
  const { h, change } = await waiting(t);
  h.callee("tasks.held_revise", () => ({ ok: true }));
  await change();
  const e = h.events.find((x: { name: string }) => x.name === "gate.revised") as unknown as { payload: { was: string; now: string } };
  assert.deepEqual([e.payload.was, e.payload.now], ["OLD words", "NEW words"]);
});

/** Somebody else's change of the words lands at once, whatever is under way. True: it took. */
function elsewhere(w: Awaited<ReturnType<typeof waiting>>, body: string): boolean {
  const now = w.held();
  const input = { ...DM, body };
  return reviseHoldInput(w.h.db, now, input, `other:${body}`, hashOf("chat.message_person", 1, input, bot, alice.id));
}
const MOMENTS = 40;

test("words that change at any moment while a yes is under way: the old ones are not sent", async (t) => {
  let caught = 0;
  for (let n = 0; n < MOMENTS; n += 1) {
    const w = await waiting(t);
    const answer = w.yes().then(() => "accepted", why);
    for (let i = 0; i < n; i += 1) await Promise.resolve();
    const took = elsewhere(w, "OTHER words");
    if ((await answer) === "changed") caught += 1;
    assert.deepEqual(w.sent, took ? [] : ["OLD words"], `moment ${n}`);
  }
  assert.ok(caught > 0, "at least once the words changed after the yes had read them");
});

test("two changes at the same moment: the second never goes over words its writer did not see", async (t) => {
  let caught = 0;
  for (let n = 0; n < MOMENTS; n += 1) {
    const w = await waiting(t);
    let drawn = 0;
    w.h.callee("tasks.held_revise", () => (drawn++, { ok: true }));
    const answer = w.change().then(() => "accepted", why);
    for (let i = 0; i < n; i += 1) await Promise.resolve();
    const before = (w.held().input as { body: string }).body;
    elsewhere(w, "OTHER words");
    if ((await answer) === "changed") {
      caught += 1;
      assert.equal(drawn, 0, `moment ${n}: a refused change does not touch the card`);
      assert.equal((w.held().input as { body: string }).body, "OTHER words", `moment ${n}`);
    } else if (before === "OLD words") {
      const e = w.h.events.find((x: { name: string }) => x.name === "gate.revised") as unknown as { payload: { was: string } };
      assert.equal(e.payload.was, "OTHER words", `moment ${n}: accepted only on top of the words that were there`);
    }
  }
  assert.ok(caught > 0, "at least once the words changed after the change had read them");
});
