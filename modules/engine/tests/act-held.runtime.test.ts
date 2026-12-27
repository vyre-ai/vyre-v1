// Where a job from Home belongs is asked of the running engine. A stopped server holds every act; the server after it does not ask the stopped one.
import test from "node:test";
import assert from "node:assert/strict";
import { hostSeams } from "../impl.ts";
import { bindBeforeAct, heldAct } from "../../../agent/src/tools/home-gate.ts";
import { scriptedProvider } from "../../../agent/src/turn-engine/scripted-session.ts";
import type { EngineHostSeam } from "../runtime.ts";

const hostOf = (): EngineHostSeam => ({
  holder: "host:spc_enginetest",
  openSession: scriptedProvider({ script: () => [{ type: "done" }] }).openSession,
  now: () => 1_760_000_000_000,
  postAs: async () => ({}),
  async call(cap) {
    throw new Error(`unexpected ${cap}`);
  },
});
const act = () => heldAct("thr_acts", "agt_intake");

test("an act is held while the server stops, and goes on under the next server", async () => {
  try {
    hostSeams.setEngineHost(hostOf());
    // what the engine of a server that stopped answers: its database is closed
    bindBeforeAct(async () => {
      throw new Error("The database is closed.");
    });
    hostSeams.setEngineHost(null);
    assert.match((await act()) ?? "it went on", /^Not done\./, "still under way while the server stops: held");

    hostSeams.setEngineHost(hostOf());
    assert.equal(await act(), null, "the next server does not ask the stopped one");
  } finally {
    bindBeforeAct(null);
    hostSeams.setEngineHost(null);
  }
});
