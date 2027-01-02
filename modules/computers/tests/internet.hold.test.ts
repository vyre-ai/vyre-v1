// 731: with an internet address set, nothing an agent runs stays on a road around it, and what would not stop is said.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as impl from "../impl.ts";
import { internetGet, internetSet } from "../handlers/internet.ts";
import { holdInternet, provision, stillOutside, wake } from "../handlers/lifecycle.ts";
import { bindInternetPort } from "../internet.ts";
import { outsideDoor } from "../door-box.ts";
import { bindSpaceBrowser } from "../sbrowser/port.ts";
import { harness } from "../fixtures/harness.ts";

async function rig(port: { terminals?: () => number } = {}) {
  const h = harness({
    respond: {
      "vault.folders.create": () => ({ folder: { id: "fld_1" } }),
      "vault.item.put": () => ({ item: { id: "itm_1", handle: "#Internet_address" } }),
    },
  } as never);
  h.raw.run(readFileSync(new URL("../migrations/0008_internet.sql", import.meta.url), "utf8"));
  // a person pressing Save in the app
  Object.assign(h.ctx, { origin: "user" });
  const id = (await provision(h.ctx, { agentId: "agt_dex", idempotencyKey: "k-dex" })).computer.computerId;
  const runs = async (): Promise<boolean> => (await h.fake.host.probe(id)).running;
  h.fake.host.outside = runs;
  bindInternetPort({ changed: async () => {}, test: async () => ({ ok: true, line: "" }), problem: () => null, enforce: async () => port.terminals?.() ?? 0 });
  const state = (): unknown => h.rows("SELECT state FROM computers_computers")[0]?.["state"];
  const save = () => internetSet(h.ctx, { address: "http://proxy.example.com:9000", idempotencyKey: "k-save" });
  const pass = () => impl.periodic["computers.browser_room"].run(h.ctx);
  return { h, id, runs, state, save, pass };
}

test("saving an address stops a computer running around it, and says nothing is left", async (t) => {
  t.after(() => bindInternetPort(undefined));
  const r = await rig();
  await wake(r.h.ctx, { computerId: r.id });
  const got = await r.save();
  assert.equal(r.state(), "asleep");
  assert.equal("problem" in got, false);
});

test("a computer that will not stop is said on the screen and tried again every pass", async (t) => {
  t.after(() => bindInternetPort(undefined));
  const r = await rig();
  await wake(r.h.ctx, { computerId: r.id });
  const stop = r.h.fake.host.stop.bind(r.h.fake.host);
  let busy = true;
  r.h.fake.host.stop = async (a) => {
    if (busy) throw new Error("docker is busy");
    return stop(a);
  };
  const got = await r.save();
  assert.match(String(got.problem), /^1 still running outside this address/);
  await r.pass();
  assert.equal(await r.runs(), true);
  busy = false;
  await r.pass();
  assert.equal(await r.runs(), false);
  assert.equal("problem" in (await internetGet(r.h.ctx)), false);
});

test("one that finishes waking after the save is stopped by the next pass", async (t) => {
  t.after(() => bindInternetPort(undefined));
  const r = await rig();
  await r.save();
  // the row still says asleep while the container is already up
  let up = true;
  r.h.fake.host.outside = async () => up;
  r.h.fake.host.cut = async () => {
    up = false;
  };
  await r.pass();
  assert.equal(up, false);
});

test("terminals that would not stop are counted until they do", async (t) => {
  t.after(() => bindInternetPort(undefined));
  let left = 2;
  const r = await rig({ terminals: () => left });
  assert.match(String((await r.save()).problem), /^2 still running outside this address\. .* stop them\.$/);
  left = 0;
  await r.pass();
  assert.equal("problem" in (await internetGet(r.h.ctx)), false);
});

test("outside means running, with an address set, on a network that has a road out", async () => {
  let internal = false;
  const o = {
    door: () => "http://vyre-host:3181" as string | null,
    runner: true,
    http: async () => ({ status: 200, headers: {}, body: new TextEncoder().encode(JSON.stringify({ Internal: internal })) }),
    api: { containerRunning: async () => true },
  };
  assert.equal(await outsideDoor(o as never, "c", "n"), true);
  internal = true;
  assert.equal(await outsideDoor(o as never, "c", "n"), false);
  assert.equal(await outsideDoor({ ...o, door: () => null } as never, "c", "n"), false);
});

test("the half-minute check asks the agent browser every time, and counts it while it fails", async (t) => {
  t.after(() => {
    bindInternetPort(undefined);
    bindSpaceBrowser(null);
  });
  const r = await rig();
  let asked = 0;
  let broken = false;
  bindSpaceBrowser({ fitDoor: async () => { asked++; if (broken) throw new Error("docker is busy"); } } as never);
  await r.save();
  broken = true;
  const before = asked;
  await holdInternet(r.h.ctx);
  assert.deepEqual([asked - before, stillOutside()], [1, 1]);
  broken = false;
  await holdInternet(r.h.ctx);
  assert.deepEqual([asked - before, stillOutside()], [2, 0]);
});
