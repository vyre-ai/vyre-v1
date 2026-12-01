// "Services on this server" (rc.48): the handlers write and read the approved list, say why an address cannot be approved, and emit an event for every change (the audit). Run against the
// registry's schemas with the module's own tables. Who may call them (a Space admin only) is the manifest's: perm server.network, level manage, audited, checked at the end of this file.
// @reads /generated/registry.json
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { validate } from "../../../packages/contracts/src/jsonschema.ts";
import type { JsonSchema } from "../../../packages/contracts/src/types.ts";
import { VyreErr } from "../../../packages/contracts/src/errors.ts";
import { harness, NOW } from "../fixtures/db.ts";
import { handlers } from "../handlers/index.ts";

const registry = JSON.parse(readFileSync(new URL("../../../generated/registry.json", import.meta.url), "utf8")) as {
  $defs: Record<string, JsonSchema>;
  capabilities: Array<{ name: string; output: JsonSchema; permission?: string; level?: string; audit?: string }>;
};
const checked = (cap: string, out: unknown): void => {
  const c = registry.capabilities.find((x) => x.name === cap)!;
  assert.deepEqual(validate(c.output, out, "", registry.$defs), [], `${cap} answers in its declared shape`);
};
const call = (name: string, ctx: unknown, input: unknown): Promise<any> =>
  (handlers as unknown as Record<string, (c: unknown, i: unknown) => Promise<unknown>>)[name]!(
    ctx,
    input,
  ) as Promise<any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const codeOf = (e: unknown): string => (e instanceof VyreErr ? e.error.code : "other");
const refused = async (p: Promise<unknown>): Promise<VyreErr> => {
  try {
    await p;
  } catch (e) {
    assert.ok(e instanceof VyreErr, String(e));
    return e;
  }
  throw new Error("expected a refusal");
};

test("an admin allows a service: it is stored, listed, audited, and answers in its declared shape", async () => {
  const h = harness({ principal: "usr_admin" });
  assert.deepEqual((await call("network.local_services", h.ctx, {})).services, []);
  const out = await call("network.local_service_add", h.ctx, {
    address: "http://host.docker.internal:4460/",
    label: "  Document Studio ",
  });
  checked("network.local_service_add", out);
  assert.equal(out.added, true);
  assert.deepEqual(
    { ...out.service, serviceId: "x" },
    {
      serviceId: "x",
      address: "http://host.docker.internal:4460",
      scheme: "http",
      host: "host.docker.internal",
      port: 4460,
      label: "Document Studio",
      addedBy: "usr_admin",
      addedAt: NOW,
    },
  );
  assert.match(out.service.serviceId, /^lsv_[0-9a-f]{16}$/);
  const list = await call("network.local_services", h.ctx, {});
  checked("network.local_services", list);
  assert.equal(list.services.length, 1);
  assert.deepEqual(
    h.events.map((e) => e.name),
    ["network.local_service_added"],
  );
  assert.deepEqual(h.events[0]!.payload, {
    serviceId: out.service.serviceId,
    address: "http://host.docker.internal:4460",
    label: "Document Studio",
  });
});

test("the same address again changes nothing and says so; a path makes it a different approval", async () => {
  const h = harness();
  const first = await call("network.local_service_add", h.ctx, { address: "http://localhost:3000" });
  const again = await call("network.local_service_add", h.ctx, { address: "http://LOCALHOST:3000/" });
  assert.equal(again.added, false);
  assert.equal(again.service.serviceId, first.service.serviceId);
  const part = await call("network.local_service_add", h.ctx, { address: "http://localhost:3000/api" });
  assert.equal(part.added, true);
  assert.equal((await call("network.local_services", h.ctx, {})).services.length, 2);
  assert.equal(h.events.length, 2, "only real changes are events");
});

test("what cannot be allowed is refused in words and nothing is stored", async () => {
  const h = harness();
  for (const [address, words] of [
    ["http://169.254.169.254:80", /never allowed/],
    ["http://[fd00:ec2::254]:80", /metadata/],
    ["http://metadata.google.internal:80", /metadata/],
    ["http://example.com:4460", /Only host\.docker\.internal/],
    ["http://8.8.8.8:4460", /public address/],
    ["http://host.docker.internal", /port/],
    ["not an address", /not an address/],
    ["", /not an address/],
  ] as const) {
    const e = await refused(call("network.local_service_add", h.ctx, { address }));
    assert.equal(e.error.code, "validation.bad_input", address);
    assert.match(e.error.message ?? "", words, address);
  }
  assert.deepEqual((await call("network.local_services", h.ctx, {})).services, []);
  assert.deepEqual(h.events, []);
});

test("removing a service stops allowing it and is audited; an unknown one is a no-op", async () => {
  const h = harness();
  const { service } = await call("network.local_service_add", h.ctx, { address: "http://10.0.0.5:9000/x" });
  assert.deepEqual(await call("network.local_service_remove", h.ctx, { serviceId: "lsv_unknown" }), { removed: false });
  const gone = await call("network.local_service_remove", h.ctx, { serviceId: service.serviceId });
  checked("network.local_service_remove", gone);
  assert.deepEqual(gone, { removed: true });
  assert.deepEqual((await call("network.local_services", h.ctx, {})).services, []);
  assert.deepEqual(h.events.at(-1), {
    name: "network.local_service_removed",
    subject: `service/${service.serviceId}`,
    payload: { serviceId: service.serviceId, address: "http://10.0.0.5:9000/x" },
    vis: undefined,
  });
});

test("the list has a limit", async () => {
  const h = harness();
  for (let i = 0; i < 50; i++)
    await call("network.local_service_add", h.ctx, { address: `http://localhost:${3000 + i}` });
  const e = await refused(call("network.local_service_add", h.ctx, { address: "http://localhost:4000" }));
  assert.equal(codeOf(e), "validation.precondition_failed");
});

test("only a Space admin may use them: the manifest asks for server.network, the add and remove at manage level, both audited", () => {
  for (const name of ["network.local_services", "network.local_service_add", "network.local_service_remove"]) {
    const c = registry.capabilities.find((x) => x.name === name)!;
    assert.ok(c, name);
    assert.equal(c.permission, "server.network", name);
  }
  for (const name of ["network.local_service_add", "network.local_service_remove"]) {
    const c = registry.capabilities.find((x) => x.name === name)!;
    assert.equal(c.level, "manage", name);
    assert.equal(c.audit, "always", name);
  }
});
