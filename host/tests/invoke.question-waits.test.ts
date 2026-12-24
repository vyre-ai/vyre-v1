// An agent that may read a request and not change it is told why. One that cannot read it gets the plain refusal, so it does not learn that the request exists.
import test from "node:test";
import assert from "node:assert/strict";
import { AccessSnapshot, authorize } from "../../kernel/src/authorize/index.ts";
import { fail } from "../src/routes/errors.ts";
import { createInvoke, indexCapabilities } from "../src/invoke.ts";
import type { CtxSeed, InvokeDeps } from "../src/invoke.ts";
import type { CapabilityDef } from "../../packages/contracts/src/types.ts";

const cap = (name: string, effects: "read" | "write", permission: string | null): CapabilityDef =>
  ({
    v: 1,
    name,
    summary: "s",
    input: { type: "object" },
    output: { type: "object" },
    errors: [],
    resource: { type: "task", id: "/taskId" },
    permission,
    level: effects === "read" ? "view" : "edit",
    risk: "low",
    effects,
    emits: [],
    idempotency: "natural",
    surfaces: {},
    examples: [],
  }) as unknown as CapabilityDef;

async function refusal(reads: boolean): Promise<string> {
  const s = new AccessSnapshot();
  s.putPrincipal({ id: "usr_dana", kind: "person", status: "active", name: "Dana" });
  s.putPrincipal({ id: "agt_a", kind: "agent", status: "active", name: "Worker" });
  s.putResource({ id: "spc_1", type: "space", parent_id: null, label: 0, owner_id: "usr_dana", holds: 0 });
  s.putResource({ id: "tsk_1", type: "task", parent_id: "spc_1", label: 0, owner_id: "usr_dana", holds: 0 });
  const deps = {
    caps: indexCapabilities([cap("tasks.get", "read", null), cap("tasks.update", "write", "tasks.task.edit")]),
    validateInput: () => [],
    // what the kernel says in the live case (test/request-behind.live.test.ts): the agent holds nothing that changes this request
    authorize: (req: Parameters<InvokeDeps["authorize"]>[0]) =>
      req.cap === "tasks.update"
        ? { ...authorize(s, req), effect: "deny", reason: "no_grant" }
        : { ...authorize(s, req), effect: "allow", reason: "ok" },
    handler: () => async () => {
      if (!reads) throw new Error("not yours");
      return {};
    },
    commit: async (b: { events: unknown[] }) => b.events.map((e, i) => ({ ...(e as object), seq: i + 1 })),
    publish: () => {},
    now: () => 1_000,
    gate: {
      refuses: async (name: string) => {
        if (name === "tasks.update") throw fail("validation.field_locked", "0".repeat(32), {});
      },
    },
  } as unknown as InvokeDeps;
  const seed: CtxSeed = { space: "spc_1", principal: { kind: "agent", id: "agt_a" }, actingFor: "usr_dana" };
  return createInvoke(deps)("tasks.update", { taskId: "tsk_1" }, seed).then(
    () => "went through",
    (e: unknown) => (e as { error?: { code?: string } }).error?.code ?? (e as Error).message,
  );
}

test("an agent that can read the request is told it waits for a person", async () => {
  assert.equal(await refusal(true), "validation.field_locked");
});

test("an agent that cannot read the request gets the plain refusal", async () => {
  assert.match(await refusal(false), /^permission\./);
});
