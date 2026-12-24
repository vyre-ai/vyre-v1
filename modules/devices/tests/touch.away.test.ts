// Opening the app on a computer ends Away and sends the catch-up; opening the phone does not (L58); any touch picks up a catch-up that waits because the person already acted. Everything is asked as the person who touches.
import test from "node:test";
import assert from "node:assert/strict";
import { handlers } from "../impl.ts";
import { harness } from "../fixtures/db.ts";
import type { DevicesCtx } from "../projections.ts";

type Calls = { cap: string; input: unknown }[];
const withAway = (ctx: DevicesCtx, calls: Calls, facts: Record<string, unknown>): DevicesCtx =>
  ({
    ...ctx,
    call: async (cap: string, input: unknown) => {
      calls.push({ cap, input });
      if (cap === "notifications.away.get") return facts;
      if (cap === "notifications.away.clear") return { waitedApprovals: 0, waitedDigest: 0, digestId: "dgs_x" };
      return { digestId: "dgs_y", items: 1 };
    },
  }) as unknown as DevicesCtx;

async function touchOn(deviceClass: "desktop" | "phone", facts: Record<string, unknown>, hours = 1) {
  const h = harness();
  const dev = await handlers["devices.register"](h.host(), { person: "usr_maya", name: "Maya's device", class: deviceClass });
  const calls: Calls = [];
  h.advance(hours * 3_600_000);
  const out = await handlers["devices.touch"](withAway(h.as("usr_maya", { device: dev.device.id }), calls, facts), {});
  return { out, caps: calls.map((c) => c.cap) };
}

test("a touch from a computer while away ends Away as the person and says they are back", async () => {
  const r = await touchOn("desktop", { away: true });
  assert.deepEqual(r.caps, ["notifications.away.get", "notifications.away.clear"]);
  assert.equal(r.out.back, true);
});

test("a touch from a phone while away does not end it", async () => {
  const r = await touchOn("phone", { away: true });
  assert.deepEqual(r.caps, ["notifications.away.get"]);
  assert.equal(r.out.back, undefined);
});

test("a touch from any device picks up a catch-up that waits because the person already acted", async () => {
  for (const cls of ["desktop", "phone"] as const) {
    const r = await touchOn(cls, { away: false, catchUp: true });
    assert.deepEqual(r.caps, ["notifications.away.get", "notifications.away.clear"], cls);
    assert.equal(r.out.back, true, cls);
  }
});

test("a person who is not away is not asked to come back, and the four-hour digest still works when they are not", async () => {
  const quiet = await touchOn("desktop", { away: false });
  assert.deepEqual(quiet.caps, ["notifications.away.get"]);
  const absent = await touchOn("desktop", { away: false }, 5);
  assert.deepEqual(absent.caps, ["notifications.away.get", "home.away_digest"]);
  assert.equal(absent.out.back, true);
});

test("an Away that ends on touch writes one catch-up, not two", async () => {
  const r = await touchOn("desktop", { away: true }, 5);
  assert.deepEqual(r.caps, ["notifications.away.get", "notifications.away.clear"]);
});

test("when notifications cannot be asked the touch still counts", async () => {
  const h = harness();
  const dev = await handlers["devices.register"](h.host(), { person: "usr_maya", name: "Mac", class: "desktop" });
  h.advance(60_000);
  const ctx = { ...h.as("usr_maya", { device: dev.device.id }), call: async () => { throw new Error("down"); } } as unknown as DevicesCtx;
  const out = await handlers["devices.touch"](ctx, {});
  assert.ok(out.lastSeenAt! > 0);
});
