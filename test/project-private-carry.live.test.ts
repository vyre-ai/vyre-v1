// On a booted server: a private thread of a project carries on in a new thread, by a reply under a message or by the button on it. Everybody in the private thread can read the new one, nobody else can, and the talk says so once.
import test from "node:test";
import assert from "node:assert/strict";
import { newAgent } from "./memory-live-kit.ts";
import { ok, okAs, world } from "./vault-turn-asker-kit.ts";

process.env["VYRE_DEV_LICENSE"] = "1"; // a project needs a licensed Space; a development build takes this

test("a private thread with several people carries on with all of them in it", async () => {
  const w = await world();
  const d = w.d;
  const settle = async () => void (await d.hooks?.pump?.());
  const reads = (who: string, threadId: string) =>
    okAs(d, who, "chat.messages.list", { threadId }).then(() => true, () => false);
  const post = async (threadId: string, body: string) => {
    const m = (await ok(d, "chat.post", { threadId, body })).message;
    return String(m.id ?? m.messageId);
  };
  try {
    const agentId = String((await newAgent(d, "Mira")).id);
    const { projectId } = await ok(d, "projects.create", { type: "project", title: "Hiring" });
    for (const principal of ["usr_mia", "usr_adam"]) await ok(d, "projects.members.set", { projectId, principal, role: "member" });
    await settle();
    const start = { kind: "chat", projectId, reach: "people", people: ["usr_adam"], agentIds: [agentId], title: "Just us" };
    const from = String((await ok(d, "threads.start", start)).thread.threadId);
    const said = [await post(from, "one"), await post(from, "two"), await post(from, "three")];
    await settle();
    assert.equal(await reads("usr_adam", from), true);
    assert.equal(await reads("usr_mia", from), false);

    const made = [
      await ok(d, "chat.thread", { threadId: from, messageId: said[0] }),
      await ok(d, "threads.continue_from", { threadId: from, messageId: said[1], title: "More" }),
      await okAs(d, "usr_adam", "threads.continue_from", { threadId: from, messageId: said[2] }),
    ].map((r) => String(r.thread.threadId));
    await settle();
    assert.equal(new Set(made).size, 3);
    for (const id of made) {
      assert.equal(await reads("usr_olivia", id), true, "the owner reads it");
      assert.equal(await reads("usr_adam", id), true, "Adam reads it");
      assert.equal(await reads("usr_mia", id), false, "Mia is on the project, not in this talk");
      await okAs(d, "usr_adam", "chat.post", { threadId: id, body: "I am in" });
    }
    const lines = ((await ok(d, "chat.messages.list", { threadId: from })).messages as { body: string }[]).filter((m) => /carries on/.test(m.body));
    assert.equal(lines.length, 3, JSON.stringify(lines));

    // two people press reply on one message at the same moment: one thread, one line more
    const both = await post(from, "four");
    const two = await Promise.all([ok(d, "chat.thread", { threadId: from, messageId: both }), okAs(d, "usr_adam", "chat.thread", { threadId: from, messageId: both })]);
    assert.equal(two[0].thread.threadId, two[1].thread.threadId);
    const count = async () => ((await ok(d, "chat.messages.list", { threadId: from })).messages as { body: string }[]).filter((m) => /carries on/.test(m.body)).length;
    assert.equal(await count(), 4);

    // Adam is suspended: Olivia can still reply, and he is not in the new thread
    const later = await post(from, "five");
    await ok(d, "members.suspend", { personId: "usr_adam" });
    await settle();
    const alone = String((await ok(d, "chat.thread", { threadId: from, messageId: later })).thread.threadId);
    assert.equal(await reads("usr_olivia", alone), true);
    assert.equal(await reads("usr_adam", alone), false);
    assert.equal(await count(), 5);
  } finally {
    await w.stop();
  }
});
