import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { spawnSync } from "node:child_process";
import { createServer, KEY } from "../../ci/fleet/cache-server.mjs";

const script = new URL("./prewarm.sh", import.meta.url).pathname;
const steps = [
  "mirror",
  "node_modules",
  "playwright",
  "docker",
  "template_dbs",
  "tsbuildinfo",
  "rust",
  "pass_cache",
  "expo",
];

test("dry run lists every prewarm step and exits 0", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "prewarm-"));
  const r = spawnSync("bash", [script], {
    env: { ...process.env, PREWARM_DRY: "1", PREWARM_ROOT: root },
    encoding: "utf8",
  });
  assert.equal(r.status, 0, r.stderr);
  for (const s of steps) assert.match(r.stdout, new RegExp(`^prewarm ${s} skip `, "m"), s);
  assert.match(r.stdout, /prewarm done failed=0/);
});

test("a real run against a local repo mirrors it, skips absent inputs and warms the pass cache", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "prewarm-"));
  const repo = path.join(root, "src");
  fs.mkdirSync(repo);
  const g = (...a: string[]) => spawnSync("git", ["-C", repo, ...a], { encoding: "utf8" });
  g("init", "-q", "-b", "main");
  fs.writeFileSync(path.join(repo, "package.json"), "{}");
  g("add", ".");
  g("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "x");
  // A stand-in for docker: it writes down what it is asked to pull and asks no registry.
  const bin = path.join(root, "bin");
  const pulls = path.join(root, "pulls.txt");
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, "docker"), `#!/bin/sh\necho "$*" >> "${pulls}"\n`, { mode: 0o755 });
  const env = {
    ...process.env,
    PATH: `${bin}${path.delimiter}${process.env.PATH}`,
    PREWARM_ROOT: path.join(root, "cache"),
    PREWARM_REPO: repo,
    PREWARM_REF: "main",
    VYRE_PASS_CACHE: path.join(root, "pass"),
  };
  const r = spawnSync("bash", [script], { env, encoding: "utf8" });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /^prewarm mirror ok .*cloned/m);
  assert.match(r.stdout, /^prewarm node_modules skip /m);
  assert.match(r.stdout, /^prewarm pass_cache ok /m);
  const listed = fs
    .readFileSync(new URL("../../ci/fleet/images.txt", import.meta.url), "utf8")
    .split("\n")
    .filter((l) => l && !l.startsWith("#"));
  assert.deepEqual(
    fs.readFileSync(pulls, "utf8").trim().split("\n"),
    listed.map((i) => `pull -q ${i}`),
  );
  assert.match(r.stdout, new RegExp(`^prewarm docker ok .*pulled ${listed.length} images`, "m"));
  const again = spawnSync("bash", [script], { env, encoding: "utf8" });
  assert.match(again.stdout, /^prewarm mirror ok .*fetched/m);
});

const call = (port: number, method: string, p: string, body?: string) =>
  new Promise<{ status: number; text: string }>((resolve, reject) => {
    const req = http.request({ port, method, path: p }, (res) => {
      let t = "";
      res.on("data", (c) => (t += c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, text: t }));
    });
    req.on("error", reject);
    req.end(body);
  });

test("cache server stores a blob once, serves it, and rejects bad keys", async () => {
  const srv = createServer(fs.mkdtempSync(path.join(os.tmpdir(), "cs-")));
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
  const port = (srv.address() as { port: number }).port;
  try {
    assert.equal((await call(port, "GET", "/k/abcdef0123")).status, 404);
    assert.equal((await call(port, "PUT", "/k/abcdef0123", "hello")).status, 201);
    assert.deepEqual(await call(port, "GET", "/k/abcdef0123"), { status: 200, text: "hello" });
    assert.equal((await call(port, "PUT", "/k/abcdef0123", "other")).status, 409);
    assert.equal((await call(port, "GET", "/k/../etc")).status, 400);
    assert.equal((await call(port, "GET", "/health")).text, "ok");
    assert.ok(KEY.test("abcdef01") && !KEY.test("ABC"));
  } finally {
    srv.close();
  }
});

test("the Caddy image the proxy test runs is prewarmed, by the digest the server ships", () => {
  const root = new URL("../../", import.meta.url).pathname;
  const compose = fs.readFileSync(path.join(root, "images/vyred/compose.server.yml"), "utf8");
  const shipped = /^\s*image:\s*(caddy:\S+@sha256:[0-9a-f]{64})\s*$/m.exec(compose)?.[1];
  assert.ok(shipped, "compose.server.yml pins a caddy image by digest");
  const listed = fs.readFileSync(path.join(root, "ci/fleet/images.txt"), "utf8").split("\n");
  assert.ok(
    listed.includes(shipped),
    "ci/fleet/images.txt lists the same caddy digest, so the chrome-real job never pulls",
  );
  const check = fs.readFileSync(path.join(root, ".github/workflows/check.yml"), "utf8");
  assert.ok(
    check.includes(`docker pull -q ${shipped} `),
    "check.yml's pinned fallback pull names the same digest as compose.server.yml",
  );
});
