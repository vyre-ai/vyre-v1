// A turn that finds the person key missing fails at once with engine.vault_locked (owner, 2 Dec): no 45 s of "Thinking" while it polls every 2 s. The chat parks the turn and offers Unlock.
import test from "node:test";
import assert from "node:assert/strict";
import { createEngineSessionHost } from "./engine-session.ts";
import type { Invoke } from "../invoke.ts";

const locked = (): Error => Object.assign(new Error("the key is not here"), { details: { reason: "vault_locked" } });

function host(extra: { lockedWaitMs?: number } = {}) {
  let sleeps = 0;
  let reads = 0;
  const invoke: Invoke = async (cap) => {
    if (cap === "vault.use") return { status: "ok", output: { itemId: "vit_1" }, traceId: "0".repeat(32) } as never;
    throw new Error(`unscripted ${cap}`);
  };
  const h = createEngineSessionHost({
    invoke,
    space: "spc_t",
    ...extra,
    sleep: async () => {
      sleeps++;
    },
    vault: {
      secret: async () => {
        reads++;
        throw locked();
      },
      signRs256: async () => "",
    },
  });
  return { h, count: () => ({ sleeps, reads }) };
}
const who = { agentId: "agt_x", asker: "usr_dana", where: "computer" } as const;

test("by default the first read that finds no key fails with engine.vault_locked, with no waiting and no second read", async () => {
  const { h, count } = host();
  await assert.rejects(
    h.source.lookup("#Claude_Code.setup_token", who),
    (e: { code?: string }) => e.code === "engine.vault_locked",
  );
  assert.deepEqual(count(), { sleeps: 0, reads: 1 });
});

test("a host that asks for a wait still polls (the option stays for callers that want it)", async () => {
  let now = 0;
  let sleeps = 0;
  const invoke: Invoke = async () => ({ status: "ok", output: { itemId: "vit_1" }, traceId: "0".repeat(32) }) as never;
  const h = createEngineSessionHost({
    invoke,
    space: "spc_t",
    lockedWaitMs: 4_000,
    lockedPollMs: 2_000,
    now: () => now,
    sleep: async (ms: number) => {
      sleeps++;
      now += ms;
    },
    vault: {
      secret: async () => {
        throw locked();
      },
      signRs256: async () => "",
    },
  });
  await assert.rejects(
    h.source.lookup("#Claude_Code.setup_token", who),
    (e: { code?: string }) => e.code === "engine.vault_locked",
  );
  assert.equal(sleeps, 2);
});
