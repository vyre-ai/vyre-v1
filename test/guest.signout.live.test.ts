// A guest holds no access to the company as a whole, and still ends their own session: after signing out their key opens nothing. Nobody ends the session of someone else that way.
import test from "node:test";
import assert from "node:assert/strict";
import { api } from "./member-key-kit.ts";
import { world } from "./guest-channel-kit.ts";

test("a guest signs out and their key stops working; the session of someone else stays", async () => {
  const w = await world();
  try {
    const g = await w.invite(w.pub, "view", "leaver@example.com", "leaver");
    const other = await w.invite(w.pub, "reply", "stayer@example.com", "stayer");
    const listed = (await api(w.d, w.maya.token, "devices.sessions.list", {})).data.sessions as Array<{ id: string }>;
    assert.equal(listed.length, 1, "the colleague has one session to aim at");

    // naming the session of someone else ends nothing, not theirs and not the caller's own
    await g.call("identity.sign_out", { sessionId: listed[0]!.id });
    assert.equal((await api(w.d, w.maya.token, "identity.whoami", {})).status, 200, "a colleague stays signed in");
    assert.equal((await g.call("identity.whoami")).status, 200, "and so does the guest who tried");

    const out = await g.call("identity.sign_out");
    assert.equal(out.status, 200, `a guest may sign out: ${out.status} ${JSON.stringify(out.data).slice(0, 160)}`);
    assert.equal((await g.call("identity.whoami")).status, 401, "the key opens nothing any more");
    assert.equal((await g.call("chat.recent")).status, 401);
    assert.equal((await other.call("identity.whoami")).status, 200, "another guest stays signed in");
  } finally {
    await w.stop();
  }
});

test("a guest who was taken out of their only channel can still sign out", async () => {
  const w = await world();
  try {
    const g = await w.invite(w.priv, "reply", "gone@example.com", "gone");
    await w.o("access.unshare", {
      subject: { kind: "person", id: g.personId },
      resource: { type: "channel", id: w.priv.channelId },
    });
    assert.equal((await g.call("identity.sign_out")).status, 200);
    assert.equal((await g.call("identity.whoami")).status, 401);
  } finally {
    await w.stop();
  }
});
