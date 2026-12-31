// On the real runtime with "Hide confidential info from AI": what the model is actually given holds no password, so a test fails if the switch is ever disconnected from the way there.
import assert from "node:assert/strict";
import test from "node:test";
import { scriptedProvider } from "../../../agent/src/turn-engine/scripted-session.ts";
import { harness } from "../fixtures/harness.ts";
import { hostSeams } from "../impl.ts";
import { bindEngine } from "../projections.ts";
import type { EngineHostSeam } from "../runtime.ts";
import { ensureRuntime } from "../runtime.ts";

const given = async (on: boolean): Promise<string> => {
  bindEngine(null);
  const h = harness();
  const model = scriptedProvider({ script: [{ type: "done" }] });
  const account = { ref: "#Dana_Claude", driver: "claude_code", provider: "anthropic", kind: "subscription", status: "ok" };
  const answers: Record<string, unknown> = {
    "settings.get": { row: { value: on, changedAt: 1 } },
    "engine.account.resolve": { allowed: true, accountRef: account.ref, payer: "usr_dana", reason: "starter" },
    "engine.accounts.list": { accounts: [account] },
  };
  hostSeams.setEngineHost({
    holder: "host:one",
    openSession: model.openSession,
    now: () => h.clock.t,
    space: "spc_test",
    invoke: async () => ({ ok: true, status: 200, body: {} }),
    // anything else asks the hooks or a neighbour that has nothing to say
    call: async (cap: string) => answers[cap] ?? { notes: [], block: null, ran: 0 },
    postAs: async () => ({}),
  } as unknown as EngineHostSeam);
  const engine = (await ensureRuntime(h.ctx))!;
  engine.openThread({ id: "thr_hide", kind: "chat", starter: "usr_dana", agents: [{ id: "agt_one", mode: "lead" }] } as never);
  engine.receive({ threadId: "thr_hide", author: { kind: "person", id: "usr_dana" }, mentions: [{ kind: "agent", id: "agt_one" }], body: "my pw is Blue-Harbor-42" } as never);
  for (let n = 0; n < 600 && model.sends() === 0; n++) await new Promise((r) => setTimeout(r, 10));
  assert.ok(model.sends() > 0, "the model was asked");
  return JSON.stringify(model.sessions.flatMap((s) => s.inputs));
};

test("off: the model is given the words as written", async () => {
  assert.match(await given(false), /Blue-Harbor-42/);
});

test("on: the model is given no password", async () => {
  const text = await given(true);
  assert.doesNotMatch(text, /Harbor/);
  assert.match(text, /password hidden/);
});
