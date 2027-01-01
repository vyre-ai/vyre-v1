// The production wiring of the sweep's store (host/src/seams/engine-session.ts): a watched run is kept and dropped through vault.watch_run as the system, and a daemon that starts takes the kept runs back.
import test from "node:test";
import assert from "node:assert/strict";
import { clearPending, pendingCount, registerPending, setSweep } from "../../sandbox/src/egress-sweep.ts";
import { createEngineSessionHost } from "../src/seams/engine-session.ts";

test("a run is kept through vault.watch_run as the system, and a start takes the kept runs back", async () => {
  clearPending();
  const calls: Array<{ cap: string; input: Record<string, unknown>; seed: Record<string, unknown> }> = [];
  const kept = [
    {
      host: "api.apify.com",
      runId: "old1",
      itemId: "vit_a",
      hosts: ["api.apify.com"],
      since: 1,
      expiresAt: Date.now() + 3_600_000,
    },
  ];
  const invoke = async (cap: string, input: unknown, seed: unknown) => {
    calls.push({ cap, input: input as Record<string, unknown>, seed: seed as Record<string, unknown> });
    return {
      status: "ok",
      output:
        cap === "vault.handle.check"
          ? { exists: true, allowsHosts: true }
          : cap === "vault.watch_run" && (input as { op: string }).op === "list"
            ? { ok: true, runs: kept }
            : { ok: true },
    };
  };
  createEngineSessionHost({ invoke, vault: { secret: async () => "" }, space: "spc_1", restoreWatched: true } as never);
  await new Promise((r) => setTimeout(r, 30));
  const listed = calls.find((c) => c.cap === "vault.watch_run")!;
  assert.deepEqual(listed.input, { op: "list" });
  assert.equal(
    calls.some((c) => c.cap === "vault.key_expiry.sweep"),
    false,
    "the expiry round starts 20 s after boot, so a boot adds no job of its own",
  );
  assert.equal(pendingCount(), 1, "the run kept before the restart is watched again");
  registerPending({
    host: "api.apify.com",
    id: "new1",
    itemId: "vit_b",
    hosts: ["api.apify.com"],
    ref: "#K.token",
    asker: "usr_dana",
  });
  await new Promise((r) => setTimeout(r, 30));
  const check = calls.find((c) => c.cap === "vault.handle.check")!;
  assert.deepEqual(check.input, { item: "K" }, "asked as the person the run is for, before it is kept");
  const add = calls.find((c) => c.input["op"] === "add")!;
  assert.equal(add.cap, "vault.watch_run");
  assert.equal(add.input["runId"], "new1");
  assert.equal(add.input["host"], "api.apify.com");
  assert.equal("id" in add.input, false);
  assert.equal(typeof add.input["expiresAt"], "number");
  assert.equal((add.seed["principal"] as { kind: string }).kind, "service");
  assert.equal(add.seed["preAuth"], true);
  setSweep(null);
  clearPending();
});

test("the look for keys that run out starts 20 s after the start, and not at all once the server stopped", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const looks = (stopped: boolean): number => {
    let n = 0;
    const invoke = async (cap: string) => {
      if (cap === "vault.key_expiry.sweep") n++;
      return { status: "ok", output: { ok: true, runs: [] } };
    };
    let end: (() => void) | undefined;
    createEngineSessionHost({
      invoke,
      vault: { secret: async () => "" },
      space: "spc_1",
      restoreWatched: true,
      atStop: (f: () => void) => (end = f),
    } as never);
    if (stopped) end!();
    t.mock.timers.tick(20_000);
    return n;
  };
  assert.equal(looks(false), 1);
  assert.equal(looks(true), 0, "its databases are closed by then");
});
