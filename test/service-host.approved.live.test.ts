// The approval list an admin keeps (network.local_service_add, lib/local-services.ts) is what a service site is checked against, at every request: a site cannot be made for an address nobody approved,
// serves once it is, and ends at the next request when the approval is removed.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import { boot, seededDir } from "./memory-live-kit.ts";
import { api, join, ok, standIn } from "./member-key-kit.ts";

test(
  "a service site follows the admin's approved list: refused before the approval, served after it, down at the next request once it is removed",
  { timeout: 120_000 },
  async () => {
    delete process.env["VYRE_ARTIFACT_HOST"];
    let hits = 0;
    const up = http.createServer((_req, res) => {
      hits++;
      res.writeHead(200, { "content-type": "text/plain" });
      res.end("the studio");
    });
    await new Promise<void>((r) => up.listen(0, "127.0.0.1", r));
    const upPort = (up.address() as { port: number }).port;
    const dir = seededDir();
    const d = await boot(dir, standIn, undefined, { vault: undefined } as unknown as NonNullable<
      Parameters<typeof boot>[3]
    >);
    try {
      const port = new URL(d.url).port;
      const rubab = await join(d, "rubab");
      const service = `127.0.0.1:${upPort}`;
      const before = await api(d, d.token, "sites.create", { name: "Studio", service, idempotencyKey: "ap-0" });
      assert.ok(before.status >= 400 && before.status < 500, `not approved yet: ${JSON.stringify(before.data)}`);
      const added = await api(d, d.token, "network.local_service_add", {
        address: `http://${service}`,
        idempotencyKey: "ap-add",
      });
      assert.equal(added.status, 200, JSON.stringify(added.data));
      const serviceId = (
        (added.data as { service?: { serviceId?: string } }).service ?? (added.data as { serviceId?: string })
      ).serviceId as string;
      assert.ok(serviceId, JSON.stringify(added.data));
      const made = await ok(d, d.token, "sites.create", {
        name: "Studio",
        service,
        serviceSlug: "docs",
        idempotencyKey: "ap-1",
      });
      const id = made.site.siteId as string;
      await ok(d, d.token, "sites.publish", { siteId: id, idempotencyKey: "ap-pub" });
      const HOST = `docs.s.localhost:${port}`;
      const opened = await ok(d, rubab.token, "sites.artifact_open", { artifactId: id, idempotencyKey: "ap-open" });
      const ask = (
        path: string,
        headers: Record<string, string> = {},
      ): Promise<{ status: number; body: string; cookie: string }> =>
        new Promise((resolve, reject) => {
          const u = new URL(d.url);
          const r = http.request(
            { host: u.hostname, port: u.port, path, headers: { host: HOST, ...headers } },
            (res) => {
              const c: Buffer[] = [];
              res.on("data", (x: Buffer) => c.push(x));
              res.on("end", () =>
                resolve({
                  status: res.statusCode ?? 0,
                  body: Buffer.concat(c).toString(),
                  cookie: /(__vyre_s=[^;]+)/.exec([res.headers["set-cookie"] ?? []].flat().join("\n"))?.[1] ?? "",
                }),
              );
            },
          );
          r.on("error", reject);
          r.end();
        });
      const session = (await ask(opened.path)).cookie;
      assert.ok(session);
      const page = await ask("/", { cookie: session });
      assert.equal(page.status, 200);
      assert.equal(page.body, "the studio");
      const served = hits;
      const removed = await api(d, d.token, "network.local_service_remove", { serviceId, idempotencyKey: "ap-rm" });
      assert.equal(removed.status, 200, JSON.stringify(removed.data));
      assert.equal((await ask("/", { cookie: session })).status, 502, "down at the next request");
      assert.equal(hits, served, "and the service was not dialled");
    } finally {
      await d.stop();
      await new Promise<void>((r) => up.close(() => r()));
      fs.rmSync(dir, { recursive: true, force: true });
    }
  },
);
