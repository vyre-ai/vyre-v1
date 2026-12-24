// K5. Recorded or it did not happen: the entry and the effect are one step. The test the design names: kill the home mid-effect, and the ledger and the world agree.
// Held today for an effect on the store: the events a call makes and its audit row are one commit (host/src/invoke.ts, step 7), so a stop before the commit leaves neither.
// Held now for a send too: the door writes a begun entry before an outward effect begins (InvokeDeps.begin), so a stop between the send and its finished entry leaves the ledger knowing.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestClock } from "../src/clock/index.ts";
import { agentSeed, AGENT, cap, createDoor, grant, OWNER, people } from "../../testkit/src/sim/door.ts";

/** What a refused call throws: the door's error envelope, or an idempotency error's own code. */
type Err = { code?: string; error?: { code?: string; details?: { reason?: string; cap?: string } } };

const HOME_STOPPED = new Error("the home stopped");

function rig(world: { sent: string[] }, stopAt: { on: boolean }) {
  const snap = people();
  grant(snap, "g_agent", AGENT, "space", "spc_sim", "use");
  grant(snap, "g_owner", OWNER, "space", "spc_sim", "use");
  return createDoor({
    clock: createTestClock(),
    snap,
    caps: [
      cap("rows.add", { emits: ["row.added"] as never, audit: "always" }),
      cap("mail.send", { effects: "outward", audit: "always", gate: { act: "none", reason: "test" } as never }),
    ],
    handlers: {
      "rows.add": (ctx, i) => {
        ctx.emit("row.added" as never, `row/${i.n}`, { n: i.n });
        return { ok: true };
      },
      "mail.send": (_ctx, i) => {
        world.sent.push(String(i.to));
        return { sent: true };
      },
    },
    beforeCommit: () => {
      if (stopAt.on) throw HOME_STOPPED;
    },
  });
}

test("K5: a stop before the commit leaves no event and no entry for a store effect; the same key is refused as maybe done, and once a person has checked, a new key lands it once", async () => {
  const world = { sent: [] as string[] };
  const stop = { on: true };
  const door = rig(world, stop);
  await assert.rejects(door.invoke("rows.add", { n: 1, idempotencyKey: "row-1" }, agentSeed(OWNER)));
  assert.equal(door.events.length, 0);
  assert.equal(door.commits.length, 0);
  stop.on = false;
  const back = door.restart();
  await assert.rejects(back.invoke("rows.add", { n: 1, idempotencyKey: "row-1" }, agentSeed(OWNER)), (e: Err) => e.error?.details?.reason === "may_have_taken_effect");
  await back.invoke("rows.add", { n: 1, idempotencyKey: "row-1-checked" }, agentSeed(OWNER));
  await back.invoke("rows.add", { n: 1, idempotencyKey: "row-1-checked" }, agentSeed(OWNER));
  assert.equal(back.events.length, 1, "the row exists once");
  assert.equal(back.commits.filter((c) => c.audit !== null).length, 1, "and so does its entry");
});

test("K5: the events and the entry of one call arrive in one commit", async () => {
  const door = rig({ sent: [] }, { on: false });
  await door.invoke("rows.add", { n: 2, idempotencyKey: "row-2" }, agentSeed(OWNER));
  assert.equal(door.commits.length, 1);
  assert.equal(door.commits[0]?.events.length, 1);
  assert.equal(door.commits[0]?.audit?.class, "allow");
});

test("K5: kill the home between a send and its entry, and the ledger knows the send was begun: the ledger and the world agree", async () => {
  const world = { sent: [] as string[] };
  const stop = { on: true };
  const door = rig(world, stop);
  await assert.rejects(door.invoke("mail.send", { to: "ana@example.com", idempotencyKey: "m-1" }, agentSeed(OWNER)));
  const entries = door.commits.filter((c) => c.cap === "mail.send");
  assert.equal(entries.length, world.sent.length, `the world holds ${world.sent.length} send(s), the ledger ${entries.length}`);
  assert.equal(entries[0]?.audit?.reason, "begun", "the entry says it was begun, not that it finished");
});

test("K5: a send whose begun entry cannot be written does not go out", async () => {
  const world = { sent: [] as string[] };
  const door = createDoor({
    clock: createTestClock(),
    snap: (() => {
      const s = people();
      grant(s, "g_agent", AGENT, "space", "spc_sim", "use");
      grant(s, "g_owner", OWNER, "space", "spc_sim", "use");
      return s;
    })(),
    caps: [cap("mail.send", { effects: "outward", audit: "always", gate: { act: "none", reason: "test" } as never })],
    handlers: { "mail.send": (_c, i) => (world.sent.push(String(i.to)), { sent: true }) },
    begin: () => {
      throw new Error("the ledger is full");
    },
  });
  await assert.rejects(door.invoke("mail.send", { to: "x", idempotencyKey: "m-2" }, agentSeed(OWNER)));
  assert.deepEqual(world.sent, []);
});
