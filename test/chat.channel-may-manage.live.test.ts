// channels.get says whether the person asking may manage the channel, so a menu never offers a member what the server would refuse.
import test from "node:test";
import assert from "node:assert/strict";
import { world } from "./guest-channel-kit.ts";
import { ok } from "./member-key-kit.ts";

test("the owner may manage a channel, a member may not, and the server refuses what the member is not offered", async () => {
  const w = await world();
  try {
    const channelId = w.pub.channelId;
    assert.equal((await w.o("channels.get", { channelId })).channel.mayManage, true);
    const asMaya = await ok(w.d, w.maya.token, "channels.get", { channelId });
    assert.equal(asMaya.channel.mayManage, false);
    await assert.rejects(ok(w.d, w.maya.token, "channels.update", { channelId, name: "renamed" }));
  } finally {
    await w.stop();
  }
});
