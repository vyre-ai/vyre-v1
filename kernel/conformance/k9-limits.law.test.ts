// @nocache  (reads files and modules outside its import closure)
// K9. Limits hold at the door: money, a person's minutes, rate. The test the design names: a Goal at its budget cannot spend one more cent by any route.
// Held: a call's rate limit (a capability's `rate`) is checked at the door, per caller or per Space, on the door's clock. Money is reserved before a step and settled after (k9-budget.law.test.ts).
// Not held yet: a person's minutes have no limit anywhere.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestClock } from "../src/clock/index.ts";
import { agentSeed, AGENT, cap, createDoor, grant, OWNER, people } from "../../testkit/src/sim/door.ts";
import { gap } from "./known-gap.ts";

function rig(c: ReturnType<typeof cap>, run: (n: number) => unknown) {
  const clock = createTestClock();
  const snap = people();
  grant(snap, "g_agent", AGENT, "space", "spc_sim", "use");
  grant(snap, "g_owner", OWNER, "space", "spc_sim", "use");
  let n = 0;
  const door = createDoor({ clock, snap, caps: [c], handlers: { [c.name]: () => run(++n) } });
  return { clock, door };
}

test("K9: the rate limit holds at the door, and opens again when the window passes on the door's clock", async () => {
  const { clock, door } = rig(cap("web.search", { effects: "read", idempotency: "natural", rate: { n: 3, perSeconds: 60, scope: "principal" } as never }), () => ({ ok: true }));
  for (let i = 0; i < 3; i++) await door.invoke("web.search", { q: String(i) }, agentSeed(OWNER));
  await assert.rejects(door.invoke("web.search", { q: "4" }, agentSeed(OWNER)), (e: { error?: { code?: string } }) => e.error?.code === "rate_limit.exceeded");
  clock.advance(61_000);
  assert.equal((await door.invoke("web.search", { q: "5" }, agentSeed(OWNER))).status, "ok");
});

gap(
  "K9: a person's minutes are a limit at the door",
  "slice 7a (minutes beside money)",
  "no limit on a person's minutes exists in the door or the ledger",
  async () => {
    const { reach } = await import("./reach.ts");
    const budget = await reach("modules/runs/budget.ts");
    assert.ok(Object.keys(budget).some((k) => /minute/i.test(k)), `modules/runs/budget.ts exports: ${Object.keys(budget).join(", ")}`);
  },
);
