// A run the agent started and never read again still cost money (egress-sweep.ts): the proxy keeps the run, and a sweep on the host asks after it with the same key, through the same rules, until it is over, and
// records it once under the provider's id. The agent is not involved; the Vault is asked for the key again, for the person it belongs to.
import test from "node:test";
import assert from "node:assert/strict";
import { createTestClock } from "../../kernel/src/clock/index.ts";
import { setKeyUseSink } from "../src/egress-ledger.ts";
import { setSpendSink } from "../src/egress-meter.ts";
import type { SpendEntry } from "../src/egress-meter.ts";
import { WATCH_MS, clearPending, pendingCount, setSweep, sweepOnce } from "../src/egress-sweep.ts";
import type { Reply, SweepDeps } from "../src/egress-sweep.ts";
import { VALUE, request, rig } from "./edge-helpers.ts";

setKeyUseSink(() => undefined);

const reply = (status: string, usd: number): Reply => ({
  status: 200,
  headers: { "content-type": "application/json" },
  body: Buffer.from(JSON.stringify({ data: { id: "fire1", status, usageTotalUsd: usd } })),
});

async function fire(o: { paths?: string[]; ref?: string; store?: SweepDeps["store"] } = {}) {
  const g = await rig(["api.apify.com"]);
  const clock = createTestClock();
  const spent: SpendEntry[] = [];
  const asked: Array<{ ref: string; asker?: string }> = [];
  const got: Array<{ host: string; path: string; headers: Record<string, string> }> = [];
  const replies: Reply[] = [];
  const state = { vault: true, spend: true };
  setSpendSink((e) => {
    if (!state.spend) throw new Error("the money could not be recorded");
    spent.push(e);
  });
  clearPending();
  const sweepDeps: SweepDeps = {
    ...(o.store ? { store: o.store } : {}),
    now: () => clock.now(),
    every: (ms, fn) => clock.setEvery(ms, fn),
    fetchSecret: async (ref, asker) => {
      asked.push({ ref, ...(asker ? { asker } : {}) });
      if (!state.vault) throw new Error("the vault key is not on this node");
      return VALUE;
    },
    get: async (host, path, headers) => {
      got.push({ host, path, headers });
      return replies.shift() ?? reply("RUNNING", 0.001);
    },
  };
  setSweep(sweepDeps);
  g.edge.context.threadId = "thr_fire";
  g.edge.context.asker = "usr_dana";
  const ph = g.edge.attach({
    itemId: "vit_a",
    value: VALUE,
    hosts: ["api.apify.com"],
    ref: o.ref ?? "#Dana_Apify.token",
    ...(o.paths ? { paths: o.paths } : {}),
  });
  await request(g.port, "api.apify.com", g.edge.ca.pem, {
    method: "POST",
    path: "/v2/acts/user~scraper/runs?fire",
    headers: { authorization: `Bearer ${ph}`, "content-type": "application/json" },
    body: "{}",
  });
  await new Promise((r) => setTimeout(r, 40));
  const tick = async (): Promise<void> => {
    await clock.advanceAsync(300_000);
    await new Promise((r) => setTimeout(r, 20));
  };
  return {
    g,
    sweepDeps,
    clock,
    spent,
    asked,
    got,
    replies,
    state,
    tick,
    done: async () => {
      setSweep(null);
      setSpendSink(null);
      clearPending();
      await g.close();
    },
  };
}

test("a run started and never read again is asked after by the host, with the key, and recorded once when it is over", async () => {
  const t = await fire();
  try {
    assert.equal(pendingCount(), 1, "the proxy kept the run");
    assert.deepEqual(t.spent, [], "a run still going records nothing");
    t.replies.push(reply("RUNNING", 0.004), reply("SUCCEEDED", 0.0123));
    await t.tick();
    assert.deepEqual(t.spent, []);
    assert.equal(pendingCount(), 1, "still going: asked again later");
    await t.tick();
    assert.deepEqual(t.spent, [
      { tool: "api.apify.com", costMicros: 12_300, estimated: false, key: "fire1", threadId: "thr_fire" },
    ]);
    assert.equal(pendingCount(), 0);
    assert.equal(t.clock.pending(), 0, "nothing left on the timer");
    await t.tick();
    assert.equal(t.spent.length, 1, "and not asked again");
    // what was asked, as whom, with what
    assert.deepEqual(t.asked[0], { ref: "#Dana_Apify.token", asker: "usr_dana" });
    assert.equal(t.got[0]!.path, "/v2/actor-runs/fire1");
    assert.equal(
      t.got[0]!.headers["authorization"],
      `Bearer ${VALUE}`,
      "the real key went out, filled by the same rules",
    );
    assert.equal(JSON.stringify(t.spent).includes(VALUE), false);
  } finally {
    await t.done();
  }
});

test("a run is watched for a day and then let go without asking", async () => {
  const t = await fire();
  try {
    t.clock.set(t.clock.now() + WATCH_MS + 1000);
    await sweepOnce();
    assert.equal(pendingCount(), 0);
    assert.equal(t.got.length, 0);
    assert.deepEqual(t.spent, []);
  } finally {
    await t.done();
  }
});

test("an item that no longer allows the question is let go with nothing asked and nothing recorded", async () => {
  const t = await fire({ paths: ["/v2/acts"] });
  try {
    await t.tick();
    assert.equal(t.got.length, 0, "GET /v2/actor-runs is not a path the item allows");
    assert.equal(pendingCount(), 0);
    assert.deepEqual(t.spent, []);
  } finally {
    await t.done();
  }
});

test("when the Vault cannot give the key, or the use cannot be recorded, the run waits and nothing is sent; when the cost cannot be recorded it is asked again and recorded once", async () => {
  const t = await fire();
  try {
    t.replies.push(reply("SUCCEEDED", 0.0123), reply("SUCCEEDED", 0.0123));
    t.state.vault = false;
    await t.tick();
    assert.equal(t.got.length, 0, "no key, nothing sent");
    assert.equal(pendingCount(), 1);
    t.state.vault = true;
    setKeyUseSink(null);
    await t.tick();
    assert.equal(t.got.length, 0, "a use that cannot be recorded is not made");
    setKeyUseSink(() => undefined);
    t.state.spend = false;
    await t.tick();
    assert.equal(t.got.length, 1);
    assert.deepEqual(t.spent, []);
    assert.equal(pendingCount(), 1, "the cost was not recorded: asked again");
    t.state.spend = true;
    await t.tick();
    assert.deepEqual(
      t.spent.map((e) => e.key),
      ["fire1"],
    );
    assert.equal(pendingCount(), 0);
  } finally {
    await t.done();
  }
});

test("with no sweep installed nothing is kept", async () => {
  clearPending();
  setSweep(null);
  const g = await rig(["api.apify.com"]);
  try {
    const ph = g.edge.attach({ itemId: "vit_a", value: VALUE, hosts: ["api.apify.com"], ref: "#X.y" });
    await request(g.port, "api.apify.com", g.edge.ca.pem, {
      method: "POST",
      path: "/v2/acts/user~scraper/runs?fire",
      headers: { authorization: `Bearer ${ph}`, "content-type": "application/json" },
      body: "{}",
    });
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(pendingCount(), 0);
  } finally {
    await g.close();
  }
});

/** The store the host gives the sweep, as the Vault's table does: a row per (host, run), added once, dropped when done. */
function memoryStore() {
  const rows = new Map<string, Parameters<NonNullable<SweepDeps["store"]>["add"]>[0]>();
  const store: NonNullable<SweepDeps["store"]> = {
    add: async (p) => {
      if (!rows.has(`${p.host} ${p.id}`)) rows.set(`${p.host} ${p.id}`, p);
    },
    done: async (host, id) => {
      rows.delete(`${host} ${id}`);
    },
    list: async () => [...rows.values()],
  };
  return { rows, store };
}

test("a restart in the middle of a run does not forget it: the run is read back from the store and recorded once", async () => {
  const m = memoryStore();
  const t = await fire({ store: m.store });
  try {
    assert.equal(m.rows.size, 1, "the run is kept in the store, with a handle and never a value");
    assert.equal(JSON.stringify([...m.rows.values()]).includes(VALUE), false);
    // the host restarts: memory is gone, the store is not
    setSweep(null);
    clearPending();
    assert.equal(pendingCount(), 0);
    setSweep({ ...t.sweepDeps, restoreAtStart: true });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(pendingCount(), 1, "taken back from the store");
    t.replies.push(reply("RUNNING", 0.004), reply("SUCCEEDED", 0.0123));
    await t.tick();
    await t.tick();
    assert.deepEqual(t.spent, [
      { tool: "api.apify.com", costMicros: 12_300, estimated: false, key: "fire1", threadId: "thr_fire" },
    ]);
    assert.equal(m.rows.size, 0, "dropped from the store once recorded");
    // a second restart finds nothing to ask after
    setSweep(null);
    clearPending();
    setSweep(t.sweepDeps);
    await t.tick();
    assert.equal(t.spent.length, 1);
  } finally {
    await t.done();
  }
});

test("a row in the store whose day has passed is dropped at start without asking; a store that cannot be read is tried again", async () => {
  const m = memoryStore();
  const t = await fire({ store: m.store });
  try {
    setSweep(null);
    clearPending();
    let fails = 1;
    const flaky: NonNullable<SweepDeps["store"]> = {
      ...m.store,
      list: async () => {
        if (fails-- > 0) throw new Error("the Vault is not there yet");
        return m.store.list();
      },
    };
    setSweep({ ...t.sweepDeps, store: flaky, restoreAtStart: true });
    await t.tick();
    assert.equal(pendingCount(), 1, "read on the next sweep");
    const asked = t.got.length;
    setSweep(null);
    clearPending();
    await t.clock.advanceAsync(WATCH_MS + 1);
    setSweep({ ...t.sweepDeps, restoreAtStart: true });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(pendingCount(), 0);
    assert.equal(m.rows.size, 0, "an expired row is dropped from the store");
    assert.equal(t.got.length, asked, "nothing was asked");
  } finally {
    await t.done();
  }
});

test("L-1: each check reads what the item allows now; an owner who narrows it, or removes the host, is obeyed at once", async () => {
  const t = await fire();
  try {
    let rules: { hosts: string[]; paths?: string[] } | null = { hosts: ["api.apify.com"] };
    t.sweepDeps.rulesOf = async () => rules;
    t.replies.push(reply("RUNNING", 0.001));
    await t.tick();
    assert.equal(t.got.length, 1, "allowed: asked");
    rules = { hosts: ["api.apify.com"], paths: ["/v2/datasets/"] }; // narrowed: the run question is no longer allowed
    await t.tick();
    assert.equal(t.got.length, 1, "nothing more asked");
    assert.equal(pendingCount(), 0, "and the run is let go");
    assert.deepEqual(t.spent, []);
  } finally {
    await t.done();
  }
  const u = await fire();
  try {
    u.sweepDeps.rulesOf = async () => null; // the item is gone
    await u.tick();
    assert.equal(u.got.length, 0);
    assert.equal(pendingCount(), 0);
  } finally {
    await u.done();
  }
});

test("L-2: one sweep at a time; a slow one is not overtaken, so a run is asked after once", async () => {
  const t = await fire();
  try {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => (release = r));
    let asks = 0;
    t.sweepDeps.get = async () => {
      asks++;
      await gate;
      return reply("SUCCEEDED", 0.01);
    };
    const a = sweepOnce();
    const b = sweepOnce();
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(asks, 1);
    release();
    await Promise.all([a, b]);
    assert.equal(t.spent.length, 1);
  } finally {
    await t.done();
  }
});
