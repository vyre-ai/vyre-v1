// A connect card for an app somebody added asks first. One that already works for the person asks nothing again.
import test from "node:test";
import assert from "node:assert/strict";
import { moduleWhens } from "../src/daemon/gate-hook.ts";

const app = (connection?: { state: string }) => ({ found: true, connector: { builtin: false }, ...(connection ? { connection } : {}) });
const seed = { principal: { kind: "agent", id: "agt_dex" }, actingFor: "usr_dana" } as never;
const asks = async (mine: unknown) => {
  const when = moduleWhens(new Map(), () => null, async () => app(), async (_cap, _input, person) => (person === "usr_dana" ? mine : app()))["connect.own_address"]!;
  return when({ service: "Nimbus" }, seed);
};

test("an added app asks first, and not again once it works for the person", async () => {
  assert.equal(await asks(app()), true);
  assert.equal(await asks(app({ state: "active" })), false);
  assert.equal(await asks(app({ state: "needs_reconnect" })), true, "a connection that stopped working asks again");
});
