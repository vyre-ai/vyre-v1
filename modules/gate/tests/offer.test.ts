// Who is offered "send by itself", and for what (TRUST-2.0).
import test from "node:test";
import assert from "node:assert/strict";
import { harness, inChatHarness } from "../fixtures/db.ts";
import type { Harness } from "../fixtures/db.ts";
import { alice, as, bob, bot, parkInput } from "../fixtures/seed.ts";

type Parked = { holdId: string; taskId: string };
const person = (p: { id: string }) => ({ id: p.id, kind: "person" as const, device: "dev_1" });

let sent = 0;
async function sendAndAllow(h: Harness, to: string[], by: { id: string }, text = "Here is the retainer.", mailboxId = "mbx_1"): Promise<Parked> {
  const input = { mailboxId, to: to.map((address) => ({ address })), subject: "Retainer", text };
  const payloadHash = `ph_${++sent}`,
    decisionId = `dec_${sent}`;
  const p = (await h.call("gate.park", parkInput({ input, threadId: "thr_chat", payloadHash, decisionId }), as(bot))) as Parked;
  const approvalToken = h.sealToken({ task: p.taskId, hold: p.holdId, decision: decisionId, hash: payloadHash, by: by.id, forPerson: null, device: "dev_1", exp: h.now() + 600_000 });
  await h.call("gate.release", { holdId: p.holdId, taskId: p.taskId, approvalToken }, person(by));
  return p;
}
const offerFor = async (h: Harness, p: Parked, who: { id: string }): Promise<unknown> => ((await h.call("gate.holds.get", { holdId: p.holdId }, person(who))) as { offer?: unknown }).offer;
const fresh = (o: Parameters<typeof harness>[0] = {}, make = harness): Harness => {
  const h = make(o);
  h.callee("mail.send", () => ({ status: "sent", messageId: "msg_1" }));
  h.callee("mail.mailbox.get", () => ({ mailbox: { address: "hello@acme.test" } }));
  h.callee("threads.get", () => ({ thread: {} }));
  return h;
};

test("the offer is made to the person the agent works for, and to nobody else who said yes", async () => {
  const h = fresh();
  await sendAndAllow(h, ["lee@acme.test"], alice);
  h.advance(1000);
  const second = await sendAndAllow(h, ["lee@acme.test"], alice);
  assert.ok(await offerFor(h, second, alice), "offered to the person the agent works for");
  const theirs = fresh({ authorize: () => true });
  await sendAndAllow(theirs, ["lee@acme.test"], bob);
  theirs.advance(1000);
  const last = await sendAndAllow(theirs, ["lee@acme.test"], bob);
  // bob is named on the card so bob can read it: what is asked here is only whether bob is offered anything
  theirs.db.run("UPDATE gate_holds SET approver = ? WHERE id = ?", JSON.stringify({ kind: "person", id: bob.id }), last.holdId);
  assert.equal(await offerFor(theirs, last, bob), undefined);
});

test("no offer for a send to several people, or for one a yes would not let go", async () => {
  for (const [to, text] of [[["lee@acme.test", "sam@acme.test"], "Hello."], [["lee@acme.test"], "Read https://acme.test/plan"]] as const) {
    const h = fresh();
    await sendAndAllow(h, [...to], alice, text);
    h.advance(1000);
    assert.equal(await offerFor(h, await sendAndAllow(h, [...to], alice, text), alice), undefined, text);
  }
});

test("a lasting yes holds for the sender it was given for, and two sends from two senders are not offered", async () => {
  const h = fresh({}, inChatHarness);
  await sendAndAllow(h, ["lee@acme.test"], alice, "One.", "mbx_2");
  h.advance(1000);
  assert.equal(await offerFor(h, await sendAndAllow(h, ["lee@acme.test"], alice), alice), undefined, "one from each sender");
  h.advance(1000);
  const offer = (await offerFor(h, await sendAndAllow(h, ["lee@acme.test"], alice), alice)) as { sender?: string; target: string };
  assert.equal(offer.sender, "mbx_1");
  await h.call("gate.allow.set", { ...offer, recipient: true }, as(alice));
  const goes = async (sender: string | undefined): Promise<boolean> =>
    ((await h.call("gate.grants.take", { act: "send", targets: ["lee@acme.test"], always: { person: alice.id, agentId: bot.id, threads: ["thr_chat"], cap: "mail.send", plain: true, ...(sender ? { sender } : {}) } }, { id: alice.id, kind: "person", origin: "gate", depth: 0 })) as { granted: boolean }).granted;
  assert.equal(await goes("mbx_1"), true);
  assert.equal(await goes("mbx_2"), false, "another sender asks again");
  assert.equal(await goes(undefined), false, "so does a send that names none");
});

test("where a stranger started somebody else's automation, what another person writes does not end the wait for their own lasting yes", async () => {
  const h = fresh({}, inChatHarness);
  await h.call("gate.allow.set", { act: "send", target: "lee@acme.test", agentId: bot.id, threadId: "thr_chat", recipient: true }, as(alice));
  const gate = { id: alice.id, kind: "person" as const, origin: "gate", depth: 0 };
  const goes = async (): Promise<boolean> =>
    ((await h.call("gate.grants.take", { act: "send", targets: ["lee@acme.test"], always: { person: alice.id, agentId: bot.id, threads: ["thr_chat"], cap: "mail.send", plain: true } }, gate)) as { granted: boolean }).granted;
  assert.equal(await goes(), true);
  await h.call("gate.taint.mark", { threads: ["thr_chat"], source: `automation:aut_1:${bob.id}` }, gate);
  await h.call("gate.grants.ask", { threadId: "thr_chat", messageId: "msg_after", asked: [] }, as(alice));
  assert.equal(await goes(), false, "only the person the work acts for ends that wait");
});
