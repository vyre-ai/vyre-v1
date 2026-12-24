// What a hosted service needs: the caller's real address behind Railway's edge, a copy of the database that can be taken off the
// host and put back, and an image that holds exactly the files the service imports.
import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, posix } from "node:path";
import { fileURLToPath } from "node:url";
import { createTestClock } from "../../../kernel/src/clock/index.ts";
import { ed25519Pair } from "../../../kernel/src/seal/index.ts";
import { createHandler, trustProxyOf } from "../src/handler.ts";
import type { TrustProxy } from "../src/handler.ts";
import { createService } from "../src/service.ts";
import { applyRestore, openStore } from "../src/store.ts";

const vyre = ed25519Pair();
const ADMIN = "a".repeat(40);
const auth = { authorization: `Bearer ${ADMIN}` };

async function run(trustProxy: TrustProxy, path = ":memory:") {
  const clock = createTestClock();
  const store = openStore(path);
  const svc = createService({ store, clock, signingSeed: vyre.seed });
  const logs: string[] = [];
  const handler = createHandler({ service: svc, adminToken: ADMIN, trustProxy, log: (l) => void logs.push(l), now: clock.now });
  const server = createServer((req, res) => void handler(req, res));
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const close = async (): Promise<void> => {
    await new Promise<void>((ok) => server.close(() => ok()));
    store.close();
  };
  const whoami = async (headers: Record<string, string>) =>
    (await (await fetch(`${base}/admin/whoami`, { headers: { ...auth, ...headers } })).json()) as { address: string; limitedAs: string };
  return { svc, base, logs, whoami, close };
}

const withDir = async (fn: (dir: string) => Promise<void> | void): Promise<void> => {
  const dir = mkdtempSync(join(tmpdir(), "license-test-"));
  try {
    await fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

test("behind Railway the caller is x-real-ip, and x-forwarded-for is not believed", async () => {
  const w = await run("x-real-ip");
  try {
    const got = await w.whoami({ "x-real-ip": "203.0.113.7", "x-forwarded-for": "198.51.100.1, 100.64.0.2" });
    assert.equal(got.address, "203.0.113.7");
    assert.equal((await w.whoami({ "x-real-ip": "2001:db8:1:2:3:4:5:6" })).limitedAs, "2001:db8:1:2::/64");
    for (const bad of ["not an address", "203.0.113.7, 203.0.113.8", ""])
      assert.equal((await w.whoami({ "x-real-ip": bad })).address, "127.0.0.1", `falls back to the socket for ${bad}`);
  } finally {
    await w.close();
  }
});

test("behind Railway two callers do not share a limit, and changing x-forwarded-for does not reset one", async () => {
  const w = await run("x-real-ip");
  try {
    const guess = async (ip: string, n: number) =>
      (await fetch(`${w.base}/admin/licenses`, { headers: { authorization: "Bearer wrong", "x-real-ip": ip, "x-forwarded-for": `10.0.0.${n}` } })).status;
    for (let i = 0; i < 10; i++) assert.equal(await guess("203.0.113.1", i), 401);
    assert.equal(await guess("203.0.113.1", 99), 429);
    assert.equal(await guess("203.0.113.2", 0), 401, "another caller has its own count");
  } finally {
    await w.close();
  }
});

test("the other settings read what they say, and a wrong one stops the start", async () => {
  assert.equal(trustProxyOf(undefined), false);
  assert.equal(trustProxyOf("0"), false);
  assert.equal(trustProxyOf("1"), "x-forwarded-for");
  assert.equal(trustProxyOf("x-real-ip"), "x-real-ip");
  assert.throws(() => trustProxyOf("yes"));
  const off = await run(false);
  try {
    assert.equal((await off.whoami({ "x-real-ip": "203.0.113.7", "x-forwarded-for": "203.0.113.8" })).address, "127.0.0.1");
  } finally {
    await off.close();
  }
  const last = await run("x-forwarded-for");
  try {
    assert.equal((await last.whoami({ "x-forwarded-for": "198.51.100.1, 203.0.113.8" })).address, "203.0.113.8");
  } finally {
    await last.close();
  }
});

test("the backup is a whole copy of the database, for the admin only", async () => {
  await withDir(async (dir) => {
    const w = await run(false, join(dir, "live.sqlite"));
    try {
      const issued = w.svc.issue({ customer: "Acme", seats: 5 });
      assert.equal((await fetch(`${w.base}/admin/backup`)).status, 401);
      const res = await fetch(`${w.base}/admin/backup`, { headers: auth });
      assert.equal(res.status, 200);
      assert.equal(res.headers.get("content-type"), "application/vnd.sqlite3");
      assert.equal(res.headers.get("cache-control"), "no-store");
      const file = join(dir, "copy.sqlite");
      writeFileSync(file, Buffer.from(await res.arrayBuffer()));
      const copy = openStore(file);
      assert.equal(copy.byId(issued.id)?.customer, "Acme", "rows still in the write-ahead log are in the copy");
      copy.close();
      assert.ok(w.logs.includes("GET /admin/backup 200"));
    } finally {
      await w.close();
    }
  });
});

test("a copy put at <database>.restore replaces the database at the next start, and the old one is kept", async () => {
  await withDir((dir) => {
    const db = join(dir, "license.sqlite");
    const row = { codeHash: "h1", customer: "Old", seats: 1, features: [], createdAt: 1 };
    const first = openStore(db);
    first.insert({ ...row, id: "lic_old" });
    const copy = first.snapshot();
    first.insert({ ...row, id: "lic_later", codeHash: "h2" });
    first.close();
    const lines: string[] = [];
    applyRestore(db, 1000, (l) => void lines.push(l));
    assert.equal(lines.length, 0, "nothing to restore, nothing done");
    writeFileSync(`${db}.restore`, copy);
    applyRestore(db, 1000, (l) => void lines.push(l));
    assert.equal(lines.length, 1);
    const now = openStore(db);
    assert.equal(now.byId("lic_old")?.customer, "Old");
    assert.equal(now.byId("lic_later"), null);
    now.close();
    const kept = openStore(`${db}.replaced-1000`);
    assert.equal(kept.byId("lic_later")?.customer, "Old");
    kept.close();
    assert.equal(existsSync(`${db}.restore`), false);
  });
});

test("a broken restore file is set aside and the database stays as it is", async () => {
  await withDir((dir) => {
    const db = join(dir, "license.sqlite");
    const first = openStore(db);
    first.insert({ id: "lic_1", codeHash: "h", customer: "Kept", seats: 1, features: [], createdAt: 1 });
    first.close();
    writeFileSync(`${db}.restore`, "this is not a database, only some text".repeat(20));
    const lines: string[] = [];
    applyRestore(db, 1000, (l) => void lines.push(l));
    assert.match(lines.join(), /not a license database/);
    assert.ok(readdirSync(dir).includes("license.sqlite.restore.rejected"));
    const now = openStore(db);
    assert.equal(now.byId("lic_1")?.customer, "Kept");
    now.close();
  });
});

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const read = (file: string): string => readFileSync(join(root, file), "utf8");

test("the image copies exactly what the service imports at run time", () => {
  const needed = new Set<string>();
  const walk = (file: string): void => {
    if (needed.has(file)) return;
    needed.add(file);
    for (const m of read(file).matchAll(/^\s*(?:import|export)\s+(?!type\s)(?:[^;"']*?\sfrom\s+)?["'](\.[^"']+)["']/gm))
      walk(posix.join(posix.dirname(file), m[1] as string));
  };
  walk("services/license/src/main.ts");
  const copied = [...read("services/license/Dockerfile").matchAll(/^COPY (.+) (\S+)\/$/gm)].flatMap((m) =>
    (m[1] as string).split(" ").map((source) => {
      assert.equal(posix.dirname(source), m[2], `${source} keeps its place`);
      return source;
    }),
  );
  assert.deepEqual(copied.sort(), [...needed].sort());
});

test("the image is pinned to the same base as the vyred image", () => {
  const base = (file: string): string | undefined => /^FROM (node:24-bookworm-slim@sha256:[0-9a-f]{64})$/m.exec(read(file))?.[1];
  assert.ok(base("services/license/Dockerfile"));
  assert.equal(base("services/license/Dockerfile"), base("images/vyred/Dockerfile"));
});
