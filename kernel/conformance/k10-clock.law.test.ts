// @nocache  (reads files and modules outside its import closure)
// K10. One clock, one world: time and the outside come only through the kernel. The test the design names: the simulated month runs with no real network and no real time.
// Held today: the kernel has a clock (kernel/src/clock) and the door takes its time from an injected `now`, so a month of calls runs under the test clock in a blink with the network cut.
// Not held today: the product reads the system clock directly in many places (the count and its baseline are scripts/clock-reads.ts and scripts/clock-baseline.json). K10 is held when that is 0.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createTestClock, realClock } from "../src/clock/index.ts";
import { agentSeed, AGENT, cap, createDoor, grant, OWNER, people } from "../../testkit/src/sim/door.ts";
import { gap } from "./known-gap.ts";

test("K10: the kernel hands out time, and a test clock replaces it without a real wait", async () => {
  assert.ok(Math.abs(realClock.now() - Date.now()) < 1000);
  const c = createTestClock(0);
  const t0 = process.hrtime.bigint();
  let ticks = 0;
  c.setEvery(3_600_000, () => ticks++);
  await c.advanceAsync(30 * 24 * 3_600_000);
  assert.equal(ticks, 720);
  assert.ok(Number(process.hrtime.bigint() - t0) / 1e6 < 2000, "a month took under two real seconds");
});

test("K10: a month of calls through the door runs under the test clock with the network cut", async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = (() => {
    throw new Error("the network is cut");
  }) as never;
  try {
    const clock = createTestClock();
    const snap = people();
    grant(snap, "g_agent", AGENT, "space", "spc_sim", "use");
    grant(snap, "g_owner", OWNER, "space", "spc_sim", "use");
    const door = createDoor({ clock, snap, caps: [cap("web.search", { effects: "read", idempotency: "natural", rate: { n: 2, perSeconds: 3600, scope: "principal" } as never })], handlers: { "web.search": () => ({ ok: true }) } });
    const began = clock.now();
    let ok = 0;
    for (let hour = 0; hour < 30 * 24; hour++) {
      for (let k = 0; k < 3; k++) await door.invoke("web.search", { q: `${hour}-${k}` }, agentSeed(OWNER)).then(() => ok++, () => undefined);
      clock.advance(3_600_000);
    }
    assert.equal(ok, 30 * 24 * 2, "two of each three an hour went through; the rate window rolled on the test clock");
    assert.equal(clock.now() - began, 30 * 24 * 3_600_000);
  } finally {
    globalThis.fetch = realFetch;
  }
});

gap(
  "K10: no product code outside the kernel's clock reads the system clock",
  "slices 1 to 7 each lower scripts/clock-baseline.json; K10 holds when it is zero",
  "1,879 direct reads (Date.now, new Date(), performance.now, setTimeout, setInterval) across the top folders",
  () => {
    const base = JSON.parse(readFileSync(new URL("../../scripts/clock-baseline.json", import.meta.url), "utf8")) as { total: Record<string, number> };
    const sum = Object.values(base.total).reduce((a, b) => a + b, 0);
    assert.equal(sum, 0, `${sum} direct reads remain: ${Object.entries(base.total).map(([k, v]) => `${k} ${v}`).join(", ")}`);
  },
);
