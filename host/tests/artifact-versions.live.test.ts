// Every version of a published page says who changed it, on a real server: a person and an agent publish, and the person opens it.
process.env["VYRE_DEV_LICENSE"] = "1";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { bootCore } from "../../fixtures/seed/core/index.ts";
import { fakePlatform } from "../src/platform/index.ts";
import type { FetchFn } from "../src/platform/probes.ts";
import { loadConfig } from "../src/daemon/config.ts";
import { startDaemon } from "../src/daemon/daemon.ts";
import type { Daemon } from "../src/daemon/daemon.ts";

const caddyFetch: FetchFn = () =>
  Promise.resolve({
    ok: true,
    status: 200,
    headers: { get: () => null },
    text: () => Promise.resolve('{"apps":{"http":{}}}'),
  });
const OWNER = "tok-usr_olivia";
const NOAH = "tok-usr_noah";

function seededDir(): string {
  const core = bootCore();
  core.store.appendBatch([
    {
      id: "evt_f47_box",
      type: "resource.created",
      sv: 1,
      trace_id: "1".repeat(32),
      actor: "svc_seed",
      vis: "space",
      entity: "resource",
      entity_id: "mbx_privatebox0001",
      payload: {
        id: "mbx_privatebox0001",
        type: "mailbox",
        parent_id: null,
        label: 0,
        owner_id: "usr_olivia",
        holds: 0,
      },
    } as never,
  ]);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-grant-"));
  core.store.db.exec("PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode = DELETE");
  fs.copyFileSync(core.file, path.join(dir, "events.db"));
  core.close();
  return dir;
}

const boot = (dir: string): Promise<Daemon> =>
  startDaemon({
    config: loadConfig(["--data-dir", dir, "--port", "0"], {}, "1.2.3"),
    platform: fakePlatform({
      os: "linux",
      hostname: "grant-live",
      free: 80e9,
      commands: {
        [`findmnt -n -o SOURCE --target ${dir}`]: { stdout: "/dev/mapper/vyre\n" },
        "lsblk -s -n -o TYPE /dev/mapper/vyre": { stdout: "crypt\ndisk\n" },
        "docker info --format {{.ServerVersion}}": { stdout: "27.1.1\n" },
      },
    }),
    fetch: caddyFetch,
    session: (h) => {
      const t = /^Bearer (.+)$/.exec(String(h["authorization"] ?? ""))?.[1];
      if (t === OWNER)
        return { space: "spc_core", principal: { kind: "person", id: "usr_olivia" }, device: "grant-live" };
      if (t === NOAH) return { space: "spc_core", principal: { kind: "person", id: "usr_noah" }, device: "grant-live" };
      if (t === "tok-agent-noah")
        return { space: "spc_core", principal: { kind: "agent", id: "agt_scout" }, actingFor: "usr_noah" };
      if (t === "tok-agent-olivia")
        return { space: "spc_core", principal: { kind: "agent", id: "agt_scout" }, actingFor: "usr_olivia" };
      return null;
    },
    intervals: { fast: 3_600_000, slow: 3_600_000, encryption: 3_600_000, commands: 3_600_000, hooks: 200, tick: 200 },
  });

const raw = async (d: Daemon, p: string, body: unknown, token = OWNER): Promise<{ status: number; text: string }> => {
  const r = await fetch(`${d.url}${p}`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(8_000),
  });
  return { status: r.status, text: await r.text() };
};

const J = (t: string): { data: Record<string, unknown> } => JSON.parse(t) as { data: Record<string, unknown> };
interface Version { n: number; by: string; byName?: string; note?: string }

test("a person and an agent change one page: opening it names each writer and what they changed", async () => {
  const dir = seededDir();
  const d = await boot(dir);
  try {
    const agent = "tok-agent-olivia";
    const first = await raw(d, "/v1/sites/artifact_publish", { title: "Numbers", html: "<p>1</p>", note: "First draft", idempotencyKey: "v1" }, agent);
    assert.equal(first.status, 200, first.text);
    const id = J(first.text).data["artifactId"] as string;
    const second = await raw(d, "/v1/sites/artifact_publish", { artifactId: id, title: "Numbers", html: "<p>2</p>", note: "Added the total", idempotencyKey: "v2" });
    assert.equal(second.status, 200, second.text);
    const open = await raw(d, "/v1/sites/artifact_open", { artifactId: id, idempotencyKey: "o1" });
    assert.equal(open.status, 200, open.text);
    const versions = J(open.text).data["versions"] as Version[];
    assert.deepEqual(versions.map((v) => [v.n, v.by, v.note]), [[2, "usr_olivia", "Added the total"], [1, "agt_scout", "First draft"]]);
    assert.ok(versions[0]!.byName, "the person has a name: " + open.text);
    // the agent that made it reads what the person changed, before it changes it again
    const got = await raw(d, "/v1/sites/get", { siteId: id }, "tok-agent-olivia");
    assert.equal(got.status, 200, got.text);
    const folderId = (J(got.text).data["site"] as { folderId: string }).folderId;
    const list = await raw(d, "/v1/files/list", { folder: folderId }, "tok-agent-olivia");
    const fileId = (J(list.text).data["files"] as { fileId: string; name: string }[]).find((f) => f.name === "index.html")?.fileId;
    assert.ok(fileId, "the agent finds index.html: " + list.text);
    const read = await raw(d, "/v1/files/read", { fileId, as: "text" }, "tok-agent-olivia");
    assert.match(read.text, /<p>2<\/p>/);
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
