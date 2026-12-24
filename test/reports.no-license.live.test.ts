// A server with no license: a person can still report a problem, through the real door.
import test from "node:test";
import assert from "node:assert/strict";
import { world } from "./support/sync-live.ts";
import { boot, call, stop } from "./support/eco-live.ts";

test("with no license a person can send Report a problem, and still cannot make any other card", async () => {
  const w = await world(true);
  await w.close();
  delete process.env["VYRE_DEV_LICENSE"];
  // the helper's Space counts as one that came from 1.x and has 30 days: start it after they are over
  const d = await boot(w.dir, (async function* () {})() as never, { vault: undefined, now: () => Date.now() + 40 * 86_400_000 });
  try {
    const off = await call(d, "reports.policy_set", { policy: "off" }); // nothing leaves this test
    assert.equal(off.status, 200, JSON.stringify(off.data));
    const sent = await call(d, "reports.submit", {
      bundle: { context: { place: "home" }, traceIds: [], events: [], versions: { app: "2", server: "2", device: "test" }, note: "It broke" },
      idempotencyKey: "no-license-report",
    });
    assert.equal(sent.status, 200, JSON.stringify(sent.data));
    const card = await call(d, "tasks.create", { idempotencyKey: "no-license-card", kind: "review", title: "Other", assigned: { kind: "role", id: "admin" }, source: { kind: "manual", id: "x" } });
    assert.equal(card.data.error?.code, "permission.license_required", JSON.stringify(card.data));
  } finally {
    await stop(d);
  }
});
