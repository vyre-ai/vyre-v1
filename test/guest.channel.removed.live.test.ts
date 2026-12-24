// A guest taken off a channel's member list, or who left it, is out (24 Dec 2026). A public channel is open to the whole Space, and a guest is not of the Space: what lets them in is being on the list, whatever the
// invite gave them. The door guest.channel.revoke covers is the other one, "Remove this access".
import test from "node:test";
import assert from "node:assert/strict";
import { api } from "./member-key-kit.ts";
import { world } from "./guest-channel-kit.ts";

for (const kind of ["public", "invite"] as const)
  for (const how of ["is removed from", "leaves"] as const)
    test(`a guest who ${how} a ${kind} channel reads and writes nothing in it, and cannot join it again by themselves`, async () => {
      const w = await world();
      try {
        const c = kind === "public" ? w.pub : w.priv;
        const g = await w.invite(c, "reply", "out@example.com", "outguest");
        const main = { threadId: c.mainThreadId };
        const reply = { threadId: (await g.call("chat.thread", { ...main, messageId: g.fresh })).data.thread.threadId as string };
        assert.equal((await g.call("chat.post", { ...reply, body: "before" })).status, 200, "while they are in, they write");
        if (how === "leaves") assert.equal((await g.call("channels.leave", { channelId: c.channelId })).status, 200);
        else await w.o("channels.members.remove", { channelId: c.channelId, personId: g.personId });
        await w.o("chat.post", { ...main, body: "AFTERWARDS-SECRET" });
        await w.o("chat.post", { ...reply, body: "AFTERWARDS-SECRET" });

        const shut = async (when: string) => {
          for (const at of [main, reply])
            for (const [cap, input] of [
              ["threads.get", at],
              ["chat.messages.list", at],
              ["chat.message.get", { ...at, messageId: g.fresh }],
              ["chat.history.page", { ...at, before: 1000 }],
              ["chat.pins.list", at],
              ["chat.catch_up", at],
              ["chat.post", { ...at, body: "still here?" }],
              ["chat.react", { ...at, messageId: g.fresh, emoji: "+1" }],
              ["chat.thread", { ...at, messageId: g.fresh }],
              ["channels.get", { channelId: c.channelId }],
            ] as Array<[string, Record<string, unknown>]>) {
              const r = await g.call(cap, input);
              assert.equal(r.status, 404, `${cap} ${when}: ${r.status} ${JSON.stringify(r.data).slice(0, 160)}`);
            }
          const reach = (await g.call("access.reach", { items: [{ type: "thread", id: c.mainThreadId }] })).data;
          assert.equal(reach.items[0].level, "none", `the page is told so ${when}`);
          for (const cap of ["channels.list", "chat.recent"])
            assert.ok(!JSON.stringify((await g.call(cap)).data).includes(c.mainThreadId), `${cap} ${when}`);
        };
        await shut("once they are out");
        assert.notEqual((await g.call("channels.join", { channelId: c.channelId })).status, 200, "joining is for the Space");
        await shut("after they tried to join");

      } finally {
        await w.stop();
      }
    });

test("a colleague who leaves a public channel still reads it and may join again: it is open to the Space", async () => {
  const w = await world();
  try {
    const call = (cap: string, input: Record<string, unknown>) => api(w.d, w.maya.token, cap, { idempotencyKey: `m-${Math.random()}`, ...input });
    const c = { channelId: w.other.channelId };
    assert.equal((await call("channels.leave", c)).status, 200);
    assert.equal((await call("chat.messages.list", { threadId: w.other.mainThreadId })).status, 200);
    assert.equal((await call("channels.join", c)).status, 200);
  } finally {
    await w.stop();
  }
});
