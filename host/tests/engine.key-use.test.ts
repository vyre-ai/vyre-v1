// The production wiring of key use (host/src/seams/engine-session.ts): the host installs the sink that writes the ledger entry through the door as the system, and the proxy's record fails when the door refuses.
import test from "node:test";
import assert from "node:assert/strict";
import { keyUseIsLedger, keyUseRecorded, recordKeyUse, setKeyUseSink } from "../../sandbox/src/egress-ledger.ts";
import { recordSpend, setSpendSink } from "../../sandbox/src/egress-meter.ts";
import { createEngineSessionHost } from "../src/seams/engine-session.ts";

const entry = { itemId: "vit_k", host: "api.example.com", method: "POST", action: "filled" } as const;

test("the engine host installs a ledger sink: a key use is one vault.key_used call as the system, and nothing about the value", async () => {
  setKeyUseSink(null);
  const calls: Array<{ cap: string; input: unknown; seed: Record<string, unknown> }> = [];
  createEngineSessionHost({
    invoke: async (cap: string, input: unknown, seed: unknown) => (
      calls.push({ cap, input, seed: seed as Record<string, unknown> }),
      { status: "ok", output: { ok: true } }
    ),
    vault: { secret: async () => "" },
    space: "spc_1",
  } as never);
  assert.equal(keyUseRecorded(), true);
  assert.equal(keyUseIsLedger(), true, "a ledger entry, not a log line");
  await recordKeyUse(entry);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.cap, "vault.key_used");
  assert.deepEqual(calls[0]!.input, entry);
  assert.deepEqual((calls[0]!.seed["principal"] as { kind: string }).kind, "service");
  assert.equal(calls[0]!.seed["preAuth"], true);
  setKeyUseSink(null);
});

test("when the door refuses the entry the record rejects, so the proxy fills nothing", async () => {
  setKeyUseSink(null);
  createEngineSessionHost({
    invoke: async () => ({ status: "denied" }),
    vault: { secret: async () => "" },
    space: "spc_1",
  } as never);
  await assert.rejects(() => recordKeyUse(entry), /could not be recorded/);
  setKeyUseSink(null);
  await assert.rejects(() => recordKeyUse(entry), /nothing records/);
});

test("what a paid API cost at the edge is recorded through engine.spend.record_tool as the system, in the chat the use was for", async () => {
  setSpendSink(null);
  const calls: Array<{ cap: string; input: unknown; seed: Record<string, unknown> }> = [];
  createEngineSessionHost({
    invoke: async (cap: string, input: unknown, seed: unknown) => (
      calls.push({ cap, input, seed: seed as Record<string, unknown> }),
      { status: "ok", output: { recorded: true } }
    ),
    vault: { secret: async () => "" },
    space: "spc_1",
  } as never);
  await recordSpend({ tool: "api.apify.com", costMicros: 12_300, estimated: false, threadId: "thr_demo" });
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.cap, "engine.spend.record_tool");
  assert.deepEqual(calls[0]!.input, {
    tool: "api.apify.com",
    costMicros: 12_300,
    estimated: false,
    threadId: "thr_demo",
  });
  assert.equal((calls[0]!.seed["principal"] as { kind: string }).kind, "service");
  setSpendSink(null);
});

test("a cost that could not be read is recorded with the unknown flag, under the real tool name and the provider's key", async () => {
  setSpendSink(null);
  const calls: Array<{ cap: string; input: Record<string, unknown> }> = [];
  createEngineSessionHost({
    invoke: async (cap: string, input: unknown) => (
      calls.push({ cap, input: input as Record<string, unknown> }),
      { status: "ok", output: { recorded: true } }
    ),
    vault: { secret: async () => "" },
    space: "spc_1",
  } as never);
  await recordSpend({ tool: "api.apify.com", costMicros: 0, estimated: true, unknown: true, key: "r1" });
  assert.deepEqual(calls[0]!.input, {
    tool: "api.apify.com",
    costMicros: 0,
    estimated: true,
    unknown: true,
    key: "r1",
  });
  setSpendSink(null);
});
