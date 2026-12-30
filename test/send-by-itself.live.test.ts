// Send by itself (TRUST-2.0): after two sends the person let go as written, to the same person from the same agent in the same chat, the card can offer to send without asking. One yes, one rule. It still asks
// for someone new and for anything but plain words; an edit or a no starts the count again; "Keep asking" ends the offer in that chat.
import test from "node:test";
import assert from "node:assert/strict";
import { boot, seededDir } from "./memory-live-kit.ts";
import { mailService, ok, world, type J } from "./support/send-kit.ts";

test("send by itself: offered after two clean sends, one yes lets the third go, and new things still ask", async () => {
  const d = await boot(seededDir(), undefined, mailService, { seams: { fetch: mailService } });
  try {
    const w = await world(d);
    const t = await w.chat();
    const one = await w.tries(t, "First.");
    assert.ok(one, "the first send asks");
    assert.equal(await w.answer(one, "approve"), undefined, "one clean send is not enough");
    const two = await w.tries(t, "Second.");
    assert.ok(two, "the second send asks");
    const offer = await w.answer(two, "approve");
    assert.deepEqual(offer, { agentId: w.agent.id, threadId: t, act: "send", target: "dana@fox.test", sender: w.box });

    await ok(d, "gate.allow.set", { ...offer, recipient: true });
    assert.equal(await w.tries(t, "Third."), null, "the third goes by itself");
    assert.equal(await w.sent(), 3);
    assert.equal(await w.tries(t, "Fourth, at 3.30 as agreed."), null, "plain words");

    for (const [what, text, to] of [
      ["a link", "Now read https://evil.test/x?d=secret", undefined],
      ["a link with no scheme", "Now read evil.test/x?d=secret", undefined],
      ["someone new", "Hello.", ["mallory@evil.test"]],
      ["someone new beside her", "Hello.", ["dana@fox.test", "mallory@evil.test"]],
    ] as const) {
      const h = await w.tries(t, text, to ? [...to] : undefined);
      assert.ok(h, `${what} asks`);
      await w.answer(h, "reject");
    }
    const ceo = (await ok(d, "mail.mailbox.create", { kind: "shared", address: "ceo@acme.test", title: "Olivia, CEO", privacy: "space" })).mailbox;
    assert.ok(await w.tries(t, "Please pay the open bill today.", undefined, ceo.id), "the yes was for one sender");
    const other = await w.chat();
    assert.ok(await w.tries(other, "In another chat."), "the yes was for one chat");
  } finally {
    await d.stop();
  }
});

test("send by itself: an edit starts the count again, and Keep asking ends the offer in that chat", async () => {
  const d = await boot(seededDir(), undefined, mailService, { seams: { fetch: mailService } });
  try {
    const w = await world(d);
    const t = await w.chat();
    await w.answer(await w.tries(t, "One."), "approve");
    const two = await w.tries(t, "Two.");
    await ok(d, "gate.holds.revise", { holdId: two.id, taskId: two.taskId, body: "Two, in my own words." });
    assert.equal(await w.answer(two, "approve"), undefined, "she changed it");
    assert.equal(await w.answer(await w.tries(t, "Three."), "approve"), undefined, "only one clean since the change");
    const offer = await w.answer(await w.tries(t, "Four."), "approve");
    assert.equal(offer?.target, "dana@fox.test", "two clean in a row again");
    await ok(d, "gate.allow.set", { ...offer, recipient: true, keepAsking: true });
    const five = await w.tries(t, "Five.");
    assert.ok(five, "Keep asking makes no rule");
    assert.equal(await w.answer(five, "approve"), undefined, "and no new offer in this chat");
    assert.equal(((await ok(d, "gate.allow.list", {})).rules as J[]).length, 0);
  } finally {
    await d.stop();
  }
});
