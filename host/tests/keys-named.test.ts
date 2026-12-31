// The two places a server opens a key for an agent without the agent holding it, and where that stops: a key the caller names is never opened for them, and only the connectors calls may look again at an app\x27s key.
import test from "node:test";
import assert from "node:assert/strict";
import { AccessSnapshot, authorize } from "../../kernel/src/authorize/index.ts";
import { createInvoke, indexCapabilities } from "../src/invoke.ts";
import { createConnectorsHost } from "../src/seams/connectors.ts";
import type { ConnectorCaller } from "../src/seams/connectors.ts";
import type { InvokeDeps } from "../src/invoke.ts";
import type { CapabilityDef } from "../../packages/contracts/src/types.ts";

test("the server opens the key a connected app was set up with, never one the caller names", async () => {
  const port = createConnectorsHost({ publicBase: () => "https://space.example", own: () => false });
  const asked: Record<string, boolean> = {};
  for (const connector of ["goodapp", "http_request", "sync_spec"]) {
    const trace = { traceId: `t_${connector}`, spanId: "s".repeat(16) };
    const caller: ConnectorCaller = {
      space: "spc_x",
      principal: { kind: "agent", id: "agt_scout" },
      trace,
      depth: 0,
      rememberVaultItem: () => undefined,
      call: async (_cap, input) => {
        asked[connector] = port.opensForApp(input);
        const ref = (input as { target: { ref: string } }).target.ref;
        port.sink(
          { value: "v", ref, handle: "#K", field: "api_key", itemId: "vit_1" },
          { space: "spc_x", principal: { kind: "agent", id: "agt_scout" }, traceId: trace.traceId, parentSpanId: trace.spanId, depth: 1 },
        );
        return {};
      },
    };
    await port.fill(caller, { connector, connectionId: "con_1", slot: "api_key", handle: "#K.api_key" });
  }
  assert.deepEqual(asked, { goodapp: true, http_request: false, sync_spec: false });
});

/** Does the call named `name` see the key as usable when it asks "for the app", for an agent that was given no key? */
async function forAppFrom(name: string): Promise<string> {
  const s = new AccessSnapshot();
  s.putPrincipal({ id: "usr_dana", kind: "person", status: "active", name: "Dana" });
  s.putPrincipal({ id: "agt_night", kind: "agent", status: "active", name: "Night" });
  s.putResource({ id: "spc_1", type: "space", parent_id: null, label: 0, owner_id: "usr_dana", holds: 0 });
  s.putResource({ id: "vfd_keys", type: "vault_folder", parent_id: "spc_1", label: 0, owner_id: "usr_dana", holds: 0 });
  s.putResource({ id: "vit_app", type: "vault_item", parent_id: "vfd_keys", label: 0, owner_id: "usr_dana", holds: 0 });
  for (const id of ["usr_dana", "agt_night"]) s.putGrant({ id: `gnt_${id}`, subject_kind: "actor", subject_id: id, resource_type: "space", resource_id: "spc_1", level: "manage" });
  const quiet = (): void => {};
  const cap = { v: 1, name, summary: "s", input: { type: "object", properties: {} }, output: { type: "object" }, errors: [], resource: { type: "space" }, permission: null, level: "member", risk: "low", effects: "read", emits: [], idempotency: "natural", surfaces: {}, examples: [] } as unknown as CapabilityDef;
  const deps: InvokeDeps = {
    caps: indexCapabilities([cap]),
    validateInput: () => [],
    authorize: (req) => authorize(s, req),
    handler: () => async (ctx) => ({ effect: ctx.authorize({ perm: null, level: "use", forApp: true }, { type: "vault_item", id: "vit_app" }).effect }),
    commit: async (b) => b.events.map((e, i) => ({ ...e, seq: i + 1 })),
    publish: quiet,
    now: () => 1_000,
    log: { debug: quiet, info: quiet, warn: quiet, error: quiet } as never,
    agentOwner: () => "usr_dana",
    membership: () => true,
    typeOf: () => undefined,
  };
  const seed = { space: "spc_1", principal: { kind: "agent" as const, id: "agt_night" }, actingFor: "usr_dana" };
  const got = (await createInvoke(deps)(name as never, {} as never, seed)) as { output: { effect: string } };
  return got.output.effect;
}

test("only the connectors calls may look at an app\x27s key again without the agent holding it", async () => {
  for (const name of ["connectors.run", "connections.test", "sync_types.sync"]) assert.equal(await forAppFrom(name), "allow", name);
  for (const name of ["notes.read", "http.send"]) assert.equal(await forAppFrom(name), "deny", name);
});
