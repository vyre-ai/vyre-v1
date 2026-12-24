// EVERYONE IS THE TEAM (checker, 24 Dec 2026). A guest invited from the Console sits in the group Everyone, so that they can be addressed; a chat shared with Everyone is still not shared with them.
// They get into a chat by a grant that names them, and a member goes on getting in through Everyone.
import test from "node:test";
import assert from "node:assert/strict";
import { api } from "./member-key-kit.ts";
import { joinGuest, world } from "./guest-channel-kit.ts";

test("a chat shared with Everyone opens for a member and stays closed for a guest invited from the Console", async () => {
  const w = await world();
  try {
    const roles = (await w.o("access.roles.list")).roles as Array<{ id: string; name: string }>;
    const inv = await w.o("members.invites.create", {
      role: roles.find((r) => r.name === "Guest")!.id,
      email: "nora@example.com",
      idempotencyKey: "ev-inv",
    });
    const nora = await joinGuest(w.d, inv.link as string, "nora");
    const as = (token: string) => (cap: string, input: Record<string, unknown>) =>
      api(w.d, token, cap, { idempotencyKey: `ev-${Math.random()}`, ...input });
    const guest = as(nora.token),
      member = as(w.maya.token);
    const everyone = { kind: "group", id: "grp_everyone" };
    const share = (type: string, id: string) =>
      w.o("access.share", { subject: everyone, resource: { type, id }, level: "use", idempotencyKey: `ev-s-${id}` });
    await share("channel", w.pub.channelId);
    const places: Array<[string, string, string, string]> = [
      ["a public channel", "channel", w.pub.channelId, w.pub.mainThreadId],
    ];
    const open: string[] = [];
    for (const [name, type, id, threadId] of places) {
      await w.say({ mainThreadId: threadId }, "For the team.");
      assert.equal((await member("chat.messages.list", { threadId })).status, 200, `a member reads ${name}`);
      for (const [cap, input] of [
        ["chat.messages.list", { threadId }],
        ["chat.post", { threadId, body: "hello" }],
        ["threads.get", { threadId }],
      ] as const) {
        const r = await guest(cap, input);
        if (r.status === 200) open.push(`${name}: ${cap}`);
      }
      const reach = await guest("access.reach", { items: [{ type, id }] });
      const theirs = await member("access.reach", { items: [{ type, id }] });
      assert.equal(theirs.status, 200, "a member may ask what they reach");
      if (reach.status === 200 && JSON.stringify(reach.data) === JSON.stringify(theirs.data))
        open.push(`${name}: access.reach ${JSON.stringify(reach.data)}`);
    }
    assert.deepEqual(open, [], "a guest got into a chat that was shared with the team");

    // the other direction: a grant that names the guest is how they get in
    await w.o("channels.members.add", { channelId: w.pub.channelId, personIds: [nora.personId] });
    const inNow = await guest("chat.messages.list", { threadId: w.pub.mainThreadId });
    assert.equal(inNow.status, 200, `added by name, they read: ${JSON.stringify(inNow.data).slice(0, 200)}`);
  } finally {
    await w.stop();
  }
});
