// On the real runtime: what lands in the queue of an agent outside Vyre when an automation's words name it, and when a person's own words do.
import assert from "node:assert/strict";
import test from "node:test";
import { scriptedProvider } from "../../../agent/src/turn-engine/scripted-session.ts";
import { AUTOMATION } from "../filled-by.ts";
import { harness } from "../fixtures/harness.ts";
import { hostSeams } from "../impl.ts";
import { bindEngine } from "../projections.ts";
import type { EngineHostSeam } from "../runtime.ts";
import { ensureRuntime } from "../runtime.ts";

test("the queue of an outside agent is told that the person did not write an automation's words", async () => {
  bindEngine(null);
  const h = harness();
  const queued: { asker: string; title: string; text: string }[] = [];
  hostSeams.setEngineHost({
    holder: "host:one",
    openSession: scriptedProvider({ script: [] }).openSession,
    now: () => h.clock.t,
    space: "spc_test",
    invoke: async () => ({ ok: true, status: 200, body: {} }),
    call: async (cap: string, input: { asker: string; title: string; text: string }) => {
      if (cap === "agents.outside.enqueue") queued.push({ asker: input.asker, title: input.title, text: input.text });
      return {};
    },
    postAs: async () => ({}),
  } as unknown as EngineHostSeam);
  const engine = (await ensureRuntime(h.ctx))!;
  engine.openThread({ id: "thr_out", kind: "chat", starter: "usr_dana", agents: [{ id: "agt_out", mode: "lead", outside: true }] } as never);
  const mentions = [{ kind: "agent", id: "agt_out" }];
  engine.receive({ threadId: "thr_out", author: { kind: "agent", id: AUTOMATION }, job: "usr_dana", mentions, body: "Check the list." } as never);
  engine.receive({ threadId: "thr_out", author: { kind: "person", id: "usr_dana" }, mentions, body: "Check it now." } as never);
  assert.deepEqual(queued, [
    { asker: "usr_dana", title: "A message from an automation, not written by the person", text: "Check the list." },
    { asker: "usr_dana", title: "A message for you", text: "Check it now." },
  ]);
});
