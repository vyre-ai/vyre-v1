// Stuck keys: a person looks at the calls that began and never said how they ended, and frees one after checking (review of v2-door finding 5).
import test from "node:test";
import assert from "node:assert/strict";
import { codeOf, harness } from "../fixtures/db.ts";

const PERSON = { kind: "person" as const, id: "usr_admin" };
const AGENT = { kind: "agent" as const, id: "agt_a" };

function rig() {
  const started = [{ key: "agt_a|mail.send|k1", principal: "agt_a", cap: "mail.send", at: 1_000 }];
  const released: string[] = [];
  const h = harness({
    keys: {
      started: async () => started.filter((r) => !released.includes(r.key)),
      release: async (k) => (released.push(k), true),
    },
  });
  return { h, released };
}
const call = (h: ReturnType<typeof harness>, cap: string, input: unknown, who: unknown): Promise<Record<string, unknown>> =>
  (h as unknown as { call(cap: string, input: unknown, who: unknown): Promise<Record<string, unknown>> }).call(cap, input, who);

test("a person sees what the call was, who asked and since when", async () => {
  const { h } = rig();
  const r = await call(h, "gate.keys.list", {}, PERSON);
  assert.deepEqual(r.keys, [{ keyId: "agt_a|mail.send|k1", capability: "mail.send", askedBy: "agt_a", startedAt: 1_000 }]);
});

test("freeing one needs the start time of the entry they were shown, and then it is freed once", async () => {
  const { h, released } = rig();
  await assert.rejects(call(h, "gate.keys.release", { keyId: "agt_a|mail.send|k1", startedAt: 999 }, PERSON), (e: unknown) => codeOf(e) === "validation.bad_input");
  assert.deepEqual(released, []);
  const r = await call(h, "gate.keys.release", { keyId: "agt_a|mail.send|k1", startedAt: 1_000 }, PERSON);
  assert.deepEqual([r.released, r.capability, r.askedBy], [true, "mail.send", "agt_a"]);
  assert.deepEqual(released, ["agt_a|mail.send|k1"]);
  await assert.rejects(call(h, "gate.keys.release", { keyId: "agt_a|mail.send|k1", startedAt: 1_000 }, PERSON), (e: unknown) => codeOf(e) === "validation.not_found");
});

test("an agent can neither look nor free", async () => {
  const { h, released } = rig();
  await assert.rejects(call(h, "gate.keys.list", {}, AGENT), (e: unknown) => codeOf(e) === "permission.role_lacks_permission");
  await assert.rejects(call(h, "gate.keys.release", { keyId: "agt_a|mail.send|k1", startedAt: 1_000 }, AGENT), (e: unknown) => codeOf(e) === "permission.role_lacks_permission");
  assert.deepEqual(released, []);
});

test("the release declares gate act authority, so an agent's attempt is held for a person at the door too", async () => {
  const { registry } = await import("../../../generated/registry.ts");
  const caps = (registry as unknown as { capabilities: { name: string; gate?: { act?: string }; audit?: string }[] }).capabilities;
  const c = caps.find((x) => x.name === "gate.keys.release");
  assert.equal(c?.gate?.act, "authority");
  assert.equal(c?.audit, "always");
});
