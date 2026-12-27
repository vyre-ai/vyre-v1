// Where a job typed on Home belongs is asked before an agent acts. While the server stops, turns still run for some seconds, and an act of theirs is still held; the next start in the same process
// (two servers one after the other, as the tests do) does not ask the engine that is closed.
import test from "node:test";
import assert from "node:assert/strict";
import { bindBeforeAct, heldAct } from "../../../agent/src/tools/home-gate.ts";
import { hostSeams } from "../impl.ts";
import { setEngineStopping } from "../projections.ts";
import type { EngineHostSeam } from "../runtime.ts";

const HELD = "This job has its own thread now.";
const host = (): EngineHostSeam => ({
  holder: "host:spc_gate",
  now: () => 1_760_000_000_000,
  openSession: async () => {
    throw new Error("no session in this test");
  },
  call: async () => ({}),
  postAs: async () => undefined,
});

test("an act is still held while the server stops, and the next start does not ask the closed engine", async () => {
  try {
    hostSeams.setEngineHost(host());
    bindBeforeAct(async () => HELD); // what the running engine answers
    hostSeams.setEngineHost(null);
    assert.equal(await heldAct("T", "juno"), HELD, "while it stops");
    hostSeams.setEngineHost(host());
    assert.equal(await heldAct("T", "juno"), null, "after the next start");
  } finally {
    hostSeams.setEngineHost(null);
    bindBeforeAct(null);
    setEngineStopping(false);
  }
});

test("a second server that starts while the first still runs leaves the first one its question", async () => {
  try {
    hostSeams.setEngineHost(host());
    bindBeforeAct(async () => HELD);
    hostSeams.setEngineHost(host());
    assert.equal(await heldAct("T", "juno"), HELD);
  } finally {
    hostSeams.setEngineHost(null);
    bindBeforeAct(null);
    setEngineStopping(false);
  }
});
