// @heavy docker
// A real container reaches the command's own proxy at its network's gateway (edge.ts): it trusts the authority, gets the host's answer, the host receives the key the proxy put in, and the container holds only
// the placeholder. The proxy serves that container's address only: a second container on the same network is not served. Needs Docker on this machine and the image node:24-slim; runs only with
// VYRE_HEAVY_DOCKER=1.
import test from "node:test";
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import https from "node:https";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import tls from "node:tls";
import { promisify } from "node:util";
import { createEdgeProvider } from "../edge.ts";
import { createEdgeCa } from "../../../sandbox/src/egress-ca.ts";
import { setKeyUseSink } from "../../../sandbox/src/egress-ledger.ts";

setKeyUseSink(() => undefined);
const run = promisify(execFile);
const ON = process.env["VYRE_HEAVY_DOCKER"] === "1";
const skip: string | false = ON ? false : "needs VYRE_HEAVY_DOCKER=1";
const docker = (...a: string[]): string => execFileSync("docker", a).toString().trim();

test(
  "a container on Docker's bridge uses the command's proxy at the gateway and only it is served: 200, the host got the key, the container holds a placeholder, a second container gets nothing",
  { skip, timeout: 180_000 },
  async () => {
    const gateway = docker("network", "inspect", "bridge", "--format", "{{(index .IPAM.Config 0).Gateway}}");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "edge-ctr-"));
    fs.chmodSync(dir, 0o755);
    const mine = docker("run", "-d", "--rm", "-v", `${dir}:/ca:ro`, "node:24-slim", "sleep", "120");
    const other = docker("run", "-d", "--rm", "node:24-slim", "sleep", "120");
    const ipOf = (id: string): string =>
      docker("inspect", id, "--format", "{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}");
    const worldCa = createEdgeCa("The real world");
    tls.setDefaultCACertificates([...tls.getCACertificates("default"), worldCa.pem]);
    const seen: string[] = [];
    const server = https.createServer({ SNICallback: (n, cb) => cb(null, worldCa.contextFor(n)) }, (q, r) => {
      seen.push(String(q.headers["x-api-key"]));
      r.end("the host says hello");
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const worldPort = (server.address() as net.AddressInfo).port;
    const KEY = `sk-ctr-${crypto.randomBytes(18).toString("base64url")}`;
    const provider = createEdgeProvider({
      address: async () => gateway,
      client: async () => ipOf(mine),
      networks: async () => ["172.17.0.0/16"],
      lookup: async () => ["203.0.113.10"],
      connect: async () => net.connect(worldPort, "127.0.0.1"),
    });
    const edge = await provider.open([{ env: "K", itemId: "vit_k", value: KEY, hosts: ["api.example.com"] }]);
    try {
      const pem = /printf '%s\\n' '([\s\S]*?)' >/.exec(edge.setup)?.[1] ?? "";
      fs.writeFileSync(path.join(dir, "ca.pem"), `${pem}\n`);
      const env = { ...edge.env, NODE_EXTRA_CA_CERTS: "/ca/ca.pem" };
      const script = `fetch("https://api.example.com/x",{headers:{"x-api-key":process.env.K}}).then(async r=>console.log(r.status,await r.text(),"K="+process.env.K.slice(0,8)),e=>console.log("failed",e.cause&&e.cause.code||e.message))`;
      const flags = Object.entries(env).flatMap(([k, v]) => ["-e", `${k}=${v}`]);
      const out = (await run("docker", ["exec", ...flags, mine, "node", "-e", script], { timeout: 60_000 })).stdout;
      assert.match(out, /200 the host says hello K=vyre_ph_/);
      assert.deepEqual(seen, [KEY]);
      assert.equal(out.includes(KEY), false);
      // a second container on the same network knows the address and the placeholder and is not served
      const stolen = (
        await run("docker", ["exec", ...flags, other, "node", "-e", script.replace('"failed"', '"refused"')], {
          timeout: 60_000,
        }).catch((e: { stdout?: string }) => ({ stdout: e.stdout ?? "" }))
      ).stdout;
      assert.doesNotMatch(stolen, /200/);
      assert.deepEqual(seen, [KEY], "the host saw one request: the one from the container the proxy is for");
    } finally {
      await edge.close();
      server.close();
      for (const id of [mine, other]) await run("docker", ["rm", "-f", id]).catch(() => undefined); // standard-ok: cleanup of containers that may be gone
      fs.rmSync(dir, { recursive: true, force: true });
    }
  },
);
