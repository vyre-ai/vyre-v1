// spaces.mine: the Spaces I am in, for the switcher. A Space knows only itself, so the list is this Space marked active, with the address a person opens to reach it; the app adds the others it has signed in to.
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { world } from "../handlers/extra/memdb.ts";
import { configureSpaceAdmin, extraHandlers } from "../handlers/extra/index.ts";
import type { ExtraCtx } from "../handlers/extra/core.ts";
import { registry } from "../../../generated/registry.ts";
import { validate } from "../../../packages/contracts/src/jsonschema.ts";

type Fn = (ctx: ExtraCtx, input: never) => Promise<unknown>;
const run = (name: "spaces.mine" | "spaces.switch_address", ctx: ExtraCtx, input: unknown = {}) =>
  (extraHandlers[name] as unknown as Fn)(ctx, input as never);

afterEach(() => configureSpaceAdmin(null));

test("the list is this Space, active, with its name and kind, and matches the contract", async () => {
  const w = world();
  configureSpaceAdmin(w.drivers);
  const out = await run("spaces.mine", w.ctx);
  assert.deepEqual(out, { spaces: [{ id: "spc_test", name: "Northwind", kind: "team", active: true }] });
  const def = registry.capabilities.find((c) => c.name === "spaces.mine")!;
  assert.deepEqual(validate(def.output, out, "", registry.$defs), []);
});

test("the address is the first public address the Space answers on", async () => {
  const w = world();
  configureSpaceAdmin({ ...w.drivers, addresses: async () => ["https://northwind.vyre.app", "https://nw.example.com"] });
  const out = (await run("spaces.mine", w.ctx)) as { spaces: Array<{ address?: string }> };
  assert.equal(out.spaces[0]!.address, "https://northwind.vyre.app");
});

test("with no public address list, a Space on its own domain is reached at that host", async () => {
  const w = world();
  configureSpaceAdmin(w.drivers);
  await run("spaces.switch_address", w.ctx, { mode: "own_domain", host: "team.example.com" });
  const out = (await run("spaces.mine", w.ctx)) as { spaces: Array<{ address?: string }> };
  assert.equal(out.spaces[0]!.address, "https://team.example.com");
});

test("a Personal Space that runs only on a device has no address", async () => {
  const w = world({ kind: "personal" });
  configureSpaceAdmin({ ...w.drivers, addresses: async () => ["https://never-for-personal.example.com"] });
  const out = (await run("spaces.mine", w.ctx)) as { spaces: Array<Record<string, unknown>> };
  assert.equal("address" in out.spaces[0]!, false);
  assert.equal(out.spaces[0]!["kind"], "personal");
});
