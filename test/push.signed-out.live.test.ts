// The running server tells the notifications module which phones are still signed in: after a sign-out, the answer for that device turns to no, so nothing more is pushed to it.
import test from "node:test";
import assert from "node:assert/strict";
import { pushPort } from "../modules/notifications/handlers/push.ts";
import { world } from "./guest-channel-kit.ts";

test("a signed-in device is signed in for pushes until the person signs out", async () => {
  const w = await world();
  try {
    const g = await w.invite(w.pub, "view", "leaver@example.com", "leaver");
    const device = (await g.call("identity.whoami")).data.deviceId as string;
    const signedIn = pushPort()?.signedIn;
    assert.ok(signedIn, "the server wires the check");
    assert.equal(await signedIn(g.personId, device), true);
    assert.equal(await signedIn("usr_somebody_else", device), false, "only for the person signed in on it");
    assert.equal((await g.call("identity.sign_out")).status, 200);
    assert.equal(await signedIn(g.personId, device), false);
  } finally {
    await w.stop();
  }
});
