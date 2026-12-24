// Adding a guest to a channel is enough (24 Dec 2026): the person who adds them gives them the access too, at the level they picked. Before this the call answered yes and the guest opened nothing, because only an
// invite ever gave a guest access, and taking them out takes that back.
import test from "node:test";
import assert from "node:assert/strict";
import { clock, waitFor } from "./memory-live-kit.ts";
import { world } from "./guest-channel-kit.ts";

type World = Awaited<ReturnType<typeof world>>;
const grantsOf = async (w: World, channelId: string, personId: string) =>
  (await w.o("access.grants.list", { resource: { type: "channel", id: channelId }, subject: { kind: "person", id: personId } })).grants as { level: string }[];

for (const kind of ["public", "invite"] as const)
  test(`a removed guest who is added to a ${kind} channel again reads and writes from then on, and is out again when removed again`, async () => {
    const w = await world();
    try {
      const c = kind === "public" ? w.pub : w.priv;
      const g = await w.invite(c, "reply", "back@example.com", "backguest");
      const at = { threadId: c.mainThreadId };
      const tries = async () => [(await g.call("chat.messages.list", at)).status, (await g.call("chat.post", { ...at, body: "hello" })).status];
      const out = async () => {
        await w.o("channels.members.remove", { channelId: c.channelId, personId: g.personId });
        assert.deepEqual(await tries(), [404, 404], "out");
        await waitFor(async () => ((await grantsOf(w, c.channelId, g.personId)).length === 0 ? true : null), 20_000);
      };
      const back = async (level?: string) => {
        clock.t += 1_000;
        await w.o("channels.members.add", { channelId: c.channelId, personIds: [g.personId], ...(level ? { level } : {}) });
      };
      await out();
      clock.t += 1_000;
      await w.o("chat.post", { ...at, body: "WHILE-AWAY" });

      await back("use");
      assert.deepEqual(await tries(), [200, 200], "added back");
      const seen = JSON.stringify((await g.call("chat.messages.list", at)).data);
      assert.ok(!seen.includes("WHILE-AWAY"), "what was said while they were out stays theirs who were in");

      await out();
      await back("view");
      const [read, write] = await tries();
      assert.equal(read, 200, "picked as Can view: reads");
      assert.notEqual(write, 200, "picked as Can view: does not write");

      // the other door that adds people to a chat, on the channel
      await out();
      clock.t += 1_000;
      await w.o("threads.members.add", { ...at, personId: g.personId });
      assert.deepEqual(await tries(), [200, 200], "added through the chat");
      await out();
    } finally {
      await w.stop();
    }
  });

test("a guest of one channel is added to another, a colleague is given nothing extra, and an invite to read only stays that", async () => {
  const w = await world();
  try {
    const g = await w.invite(w.pub, "view", "reader@example.com", "readguest");
    assert.deepEqual((await grantsOf(w, w.pub.channelId, g.personId)).map((x) => x.level), ["view"], "the invite alone decides");
    assert.notEqual((await g.call("chat.post", { threadId: w.pub.mainThreadId, body: "x" })).status, 200);
    clock.t += 1_000;
    await w.o("channels.members.add", { channelId: w.priv.channelId, personIds: [g.personId, w.maya.personId] });
    assert.equal((await g.call("chat.messages.list", { threadId: w.priv.mainThreadId })).status, 200);
    assert.deepEqual(await grantsOf(w, w.priv.channelId, w.maya.personId), [], "a colleague needs no access of their own");
  } finally {
    await w.stop();
  }
});
