// Every Run notes what its steps were shown and what they are about to change, also a Run a person made: an agent made automation may have started it, and hears how it went.
import test from "node:test";
import assert from "node:assert/strict";
import { createIdempotency } from "../../kernel/src/idempotency/index.ts";
import { createInvoke, createRateLimiter, indexCapabilities } from "../src/invoke.ts";
import type { CtxSeed, InvokeDeps } from "../src/invoke.ts";
import type { CapabilityDef } from "../../packages/contracts/src/types.ts";

const cap = (name: string, effects: "read" | "write"): CapabilityDef =>
  ({ name, v: 1, summary: "s", input: { type: "object" }, output: { type: "object" }, errors: [], resource: { type: "file", id: "/fileId" }, permission: "files.view", level: "view", risk: "low", effects, emits: [], idempotency: "natural", surfaces: {}, examples: [] }) as unknown as CapabilityDef;

/** A step of the Run of a person: `step.read` is only there when an agent had a hand in the Run. */
const STEP: CtxSeed = { space: "spc_1", principal: { kind: "person", id: "usr_dana" }, callerModule: "steps-core", run: "run_1" };

function rig(over: Partial<InvokeDeps> = {}) {
  const did: string[] = [];
  const deps: InvokeDeps = {
    caps: indexCapabilities([cap("files.get", "read"), cap("files.rename", "write")]),
    validateInput: () => [],
    authorize: () => ({ allow: true }) as unknown as ReturnType<InvokeDeps["authorize"]>,
    handler: (name) => async () => {
      did.push(name);
      return {};
    },
    commit: async () => [],
    audit: () => {},
    publish: () => {},
    idem: createIdempotency({ get: () => null, put: () => {} }),
    rate: createRateLimiter(),
    onSpan: () => {},
    log: { debug() {}, info() {}, warn() {}, error() {} },
    now: () => 1_000,
    runShown: async (run, name) => void did.push(`shown ${run} ${name}`),
    runTouches: async (run, name) => void did.push(`touches ${run} ${name}`),
    ...over,
  };
  return { invoke: createInvoke(deps), did };
}

test("a reading step of a Run of a person is noted after it ran", async () => {
  const r = rig();
  await r.invoke("files.get", { fileId: "fil_1" }, STEP);
  assert.deepEqual(r.did, ["files.get", "shown run_1 files.get"]);
});

test("a changing step of a Run of a person is noted before it runs", async () => {
  const r = rig();
  await r.invoke("files.rename", { fileId: "fil_1" }, STEP);
  assert.deepEqual(r.did, ["touches run_1 files.rename", "files.rename"]);
});

test("what could not be noted is not done and not told", async () => {
  let asked = 0;
  const fails = async (): Promise<void> => {
    asked++;
    throw new Error("the disk is full");
  };
  const change = rig({ runTouches: fails });
  await assert.rejects(change.invoke("files.rename", { fileId: "fil_1" }, STEP));
  assert.deepEqual(change.did, [], "nothing was changed");
  const read = rig({ runShown: fails });
  await assert.rejects(read.invoke("files.get", { fileId: "fil_1" }, STEP));
  assert.deepEqual([read.did, asked], [["files.get"], 2], "it was read, and the answer is kept back");
});

test("the same call outside a step is not noted", async () => {
  const r = rig();
  await r.invoke("files.get", { fileId: "fil_1" }, { ...STEP, callerModule: undefined });
  assert.deepEqual(r.did, ["files.get"]);
});
