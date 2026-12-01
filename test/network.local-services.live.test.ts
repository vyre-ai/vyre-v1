// "Services on this server" on a booted Team daemon (rc.48): only an admin allows or removes a service, a bad address is refused in words, an approved service is listed, and each add and
// removal is in the audit log. The guard itself (what an approved endpoint lets through) is lib/tests/local-services.test.ts.
import test from "node:test";
import assert from "node:assert/strict";
import { CORE_SPACE } from "../fixtures/seed/core/index.ts";
import { boot, scriptedModel, seededDir, stop } from "./support/eco-live.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";

const as =
  (d: Daemon) =>
  async (who: string, cap: string, input: unknown): Promise<{ status: number; data: any }> => {
    // eslint-disable-line @typescript-eslint/no-explicit-any
    const r = await fetch(`${d.url}/v1/${cap.replaceAll(".", "/")}`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${who}` },
      body: JSON.stringify(input),
    });
    const b = (await r.json()) as { data?: unknown };
    return { status: r.status, data: b.data ?? b };
  };

test("only an admin allows a service on this server; a member is refused, bad addresses are refused in words, and each change is audited", async () => {
  const ownerToken = { v: "" };
  const d = await boot(
    seededDir(),
    scriptedModel(async function* () {}),
    {
      vault: undefined,
      // the bearer is the person's id (the owner's own token is Olivia), as in the other Team tests
      session: (headers: Record<string, string | undefined>) => {
        const t = String(headers["authorization"] ?? "").replace(/^Bearer /, "");
        const id = t === ownerToken.v ? "usr_olivia" : t;
        return ["usr_olivia", "usr_mia"].includes(id)
          ? { space: CORE_SPACE, principal: { kind: "person" as const, id }, device: "local-services" }
          : null;
      },
    },
  );
  ownerToken.v = d.token;
  const call = as(d);
  try {
    // a member cannot read, add or remove
    for (const [cap, input] of [
      ["network.local_services", {}],
      ["network.local_service_add", { address: "http://host.docker.internal:4460", idempotencyKey: "m1" }],
      ["network.local_service_remove", { serviceId: "lsv_none", idempotencyKey: "m2" }],
    ] as const) {
      const r = await call("usr_mia", cap, input);
      assert.equal(r.status, 403, `${cap}: ${JSON.stringify(r.data)}`);
      assert.match(r.data.error.code, /^permission\./, `${cap}: ${r.data.error.code}`);
    }
    // the admin allows the studio
    assert.deepEqual((await call("usr_olivia", "network.local_services", {})).data.services, []);
    const added = await call("usr_olivia", "network.local_service_add", {
      address: "http://host.docker.internal:4460/",
      label: "Document Studio",
      idempotencyKey: "a1",
    });
    assert.equal(added.status, 200, JSON.stringify(added.data));
    assert.equal(added.data.added, true);
    assert.equal(added.data.service.address, "http://host.docker.internal:4460");
    assert.equal(added.data.service.label, "Document Studio");
    const again = await call("usr_olivia", "network.local_service_add", {
      address: "http://host.docker.internal:4460",
      idempotencyKey: "a2",
    });
    assert.equal(again.data.added, false, "the same address is not added twice");
    const listed = (await call("usr_olivia", "network.local_services", {})).data.services as Array<{ address: string }>;
    assert.deepEqual(
      listed.map((s) => s.address),
      ["http://host.docker.internal:4460"],
    );
    // what is never approved says why
    for (const [address, words] of [
      ["http://169.254.169.254:80", /never allowed/],
      ["http://example.com:4460", /Only host\.docker\.internal/],
      ["http://host.docker.internal", /port/],
    ] as const) {
      const bad = await call("usr_olivia", "network.local_service_add", { address, idempotencyKey: `b-${address}` });
      assert.equal(bad.status, 400, `${address}: ${JSON.stringify(bad.data)}`);
      assert.match(bad.data.error.message, words, address);
    }
    // the audit log holds the add; a removal takes it away and is audited too
    const serviceId = (await call("usr_olivia", "network.local_services", {})).data.services[0].serviceId as string;
    const gone = await call("usr_olivia", "network.local_service_remove", { serviceId, idempotencyKey: "r1" });
    assert.deepEqual(gone.data, { removed: true });
    assert.deepEqual((await call("usr_olivia", "network.local_services", {})).data.services, []);
    const audit = JSON.stringify((await call("usr_olivia", "audit.list", { limit: 200 })).data);
    assert.match(audit, /network\.local_service_add/);
    assert.match(audit, /network\.local_service_remove/);
  } finally {
    await stop(d);
  }
});
