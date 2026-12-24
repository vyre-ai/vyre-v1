// ctx.http is reads only for a capability not declared outward (K1 and K6, review of v2-door finding 3a): a "read" cannot send through the door's own client.
import test from "node:test";
import assert from "node:assert/strict";
import { AccessSnapshot, authorize } from "../../kernel/src/authorize/index.ts";
import { createInvoke, indexCapabilities } from "../src/invoke.ts";
import type { CtxSeed, InvokeDeps } from "../src/invoke.ts";

type DoorError = { error?: { code?: string; details?: { cap?: string; reason?: string } } };
import type { CapabilityDef } from "../../packages/contracts/src/types.ts";

const cap = (name: string, effects: string): CapabilityDef =>
  ({
    v: 1,
    name,
    summary: "s",
    input: { type: "object" },
    output: { type: "object" },
    errors: [],
    resource: { type: "space" },
    permission: null,
    level: "view",
    risk: "low",
    effects,
    emits: [],
    idempotency: "natural",
    surfaces: {},
    examples: [],
    ...(effects === "outward" ? { gate: { act: "none", reason: "a fixture" } } : {}),
  }) as unknown as CapabilityDef;

function rig(mode?: "enforce" | "record") {
  const s = new AccessSnapshot();
  s.putPrincipal({ id: "usr_dana", kind: "person", status: "active", name: "Dana" });
  s.putResource({ id: "spc_1", type: "space", parent_id: null, label: 0, owner_id: "usr_dana", holds: 0 });
  const sent: string[] = [];
  const seen: string[] = [];
  const doIt = async (ctx: { http: (url: string, init?: { method?: string; body?: string }) => Promise<unknown> }, i: { method?: string; body?: string }) => {
    await ctx.http("https://api.example.com/x", { ...(i.method ? { method: i.method } : {}), ...(i.body ? { body: i.body } : {}) });
    return { ok: true };
  };
  const deps: InvokeDeps = {
    caps: indexCapabilities([cap("things.read", "read"), cap("things.write", "write"), cap("things.send", "outward")]),
    validateInput: () => [],
    authorize: (req) => authorize(s, req),
    handler: () => doIt,
    commit: async (b) => b.events.map((e, i) => ({ ...e, seq: i + 1 })),
    services: () => ({ http: (async (_u: string, init?: { method?: string }) => (sent.push(init?.method ?? "GET"), { status: 200, text: async () => "" })) as never }),
    now: () => 1_000,
    ...(mode ? { httpWrites: mode, onHttpWrite: (a) => seen.push(`${a.cap}:${a.what}`) } : {}),
  };
  const seed: CtxSeed = { space: "spc_1", principal: { kind: "person", id: "usr_dana" } };
  return { invoke: createInvoke(deps), seed, sent, seen };
}

test("a read or a plain write that tries to POST through ctx.http is refused, and nothing is sent", async () => {
  const { invoke, seed, sent } = rig();
  for (const name of ["things.read", "things.write"]) {
    await assert.rejects(invoke(name, { method: "POST", body: "{}" }, seed), (e: unknown) => (e as DoorError).error?.details?.reason === "read_only_http");
    await assert.rejects(invoke(name, { method: "PUT" }, seed), (e: unknown) => (e as DoorError).error?.details?.reason === "read_only_http");
    await assert.rejects(invoke(name, { method: "GET", body: "x" }, seed), (e: unknown) => (e as DoorError).error?.details?.reason === "read_only_http", "a GET with a body is not a read");
  }
  assert.deepEqual(sent, []);
});

test("a read may GET and HEAD, and a capability declared outward may use every method", async () => {
  const { invoke, seed, sent } = rig();
  await invoke("things.read", {}, seed);
  await invoke("things.read", { method: "HEAD" }, seed);
  await invoke("things.send", { method: "POST", body: "{}" }, seed);
  assert.deepEqual(sent, ["GET", "HEAD", "POST"]);
});

test("in record mode a write goes through and is counted, so the capabilities that still write can be found and made outward", async () => {
  const { invoke, seed, sent, seen } = rig("record");
  await invoke("things.write", { method: "POST", body: "{}" }, seed);
  assert.deepEqual(sent, ["POST"]);
  assert.deepEqual(seen, ["things.write:POST"]);
});
