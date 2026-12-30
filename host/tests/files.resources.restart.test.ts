// The Files root folders reach the access module's tables once, however many times the daemon starts (ruling 65 with ruling 70): a second boot on the same data directory neither fails nor
// adds rows, and the folders are there for authorize.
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
import { PART_BYTES } from "../../lib/file-limits.ts";

const caddyFetch: FetchFn = () =>
  Promise.resolve({
    ok: true,
    status: 200,
    headers: { get: () => null },
    text: () => Promise.resolve('{"apps":{"http":{}}}'),
  });
const OWNER_TOKEN = "tok-usr_olivia";

test("booting twice on one data directory registers the Files root folders once and fails on nothing", async () => {
  const core = bootCore();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-files-res-"));
  core.store.db.exec("PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode = DELETE");
  fs.copyFileSync(core.file, path.join(dir, "events.db"));
  core.close();
  const boot = () =>
    startDaemon({
      config: loadConfig(["--data-dir", dir, "--port", "0", "--address", "team.example.com"], {}, "1.2.3"),
      platform: fakePlatform({
        os: "linux",
        hostname: "files-res",
        free: 80e9,
        commands: {
          [`findmnt -n -o SOURCE --target ${dir}`]: { stdout: "/dev/mapper/vyre\n" },
          "lsblk -s -n -o TYPE /dev/mapper/vyre": { stdout: "crypt\ndisk\n" },
          "docker info --format {{.ServerVersion}}": { stdout: "27.1.1\n" },
        },
      }),
      fetch: caddyFetch,
      intervals: { fast: 3_600_000, slow: 3_600_000, encryption: 3_600_000, commands: 3_600_000, hooks: 3_600_000 },
    });
  const count = (d: Awaited<ReturnType<typeof boot>>): { folders: number; rows: number } => ({
    folders: Number(
      (d.db!.all("SELECT COUNT(*) AS n FROM access_resources WHERE type = 'folder'")[0] as { n: number }).n,
    ),
    rows: Number((d.db!.all("SELECT COUNT(*) AS n FROM access_resources")[0] as { n: number }).n),
  });
  const first = await boot();
  await first.startupWork(); // the start's background work (Personal calendars) registers resources of its own: count once it is done
  const one = count(first);
  await first.stop();
  assert.ok(one.folders > 0, "the Files root folders are in the access module's tables");
  const second = await boot();
  try {
    await second.startupWork();
    assert.deepEqual(count(second), one, "a second boot adds nothing");
  } finally {
    await second.stop();
  }
});

test("folder sensitivity and large host uploads work through production paths in a Personal Space", async () => {
  const core = bootCore();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-files-personal-label-"));
  core.store.db.exec("PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode = DELETE");
  fs.copyFileSync(core.file, path.join(dir, "events.db"));
  core.close();
  const d = await startDaemon({
    config: loadConfig(["--data-dir", dir, "--port", "0", "--space-kind", "personal"], {}, "1.2.3"),
    platform: fakePlatform({
      os: "linux",
      hostname: "files-personal",
      free: 80e9,
      commands: {
        [`findmnt -n -o SOURCE --target ${dir}`]: { stdout: "/dev/mapper/vyre\n" },
        "lsblk -s -n -o TYPE /dev/mapper/vyre": { stdout: "crypt\ndisk\n" },
        "docker info --format {{.ServerVersion}}": { stdout: "27.1.1\n" },
      },
    }),
    fetch: caddyFetch,
    session: (h) =>
      /^Bearer tok-usr_olivia$/.test(String(h["authorization"] ?? ""))
        ? { space: "spc_core", principal: { kind: "person", id: "usr_olivia" }, device: "files-personal" }
        : null,
    intervals: { fast: 3_600_000, slow: 3_600_000, encryption: 3_600_000, commands: 3_600_000, hooks: 3_600_000 },
  });
  const post = async (route: string, body: unknown): Promise<{ status: number; body: Record<string, unknown> }> => {
    const response = await fetch(`${d.url}${route}`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${OWNER_TOKEN}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8_000),
    });
    return { status: response.status, body: JSON.parse(await response.text()) as Record<string, unknown> };
  };
  try {
    const tree = await post("/v1/files/tree", {});
    assert.equal(tree.status, 200, JSON.stringify(tree.body));
    const roots = (tree.body["data"] as { roots: Array<{ key: string; folderId?: string }> }).roots;
    const personal = roots.find((root) => root.key === "personal")?.folderId;
    assert.ok(personal);
    const made = await post("/v1/files/folder/create", {
      idempotencyKey: "personal-label-folder",
      parentId: personal,
      name: "Private",
    });
    assert.equal(made.status, 200, JSON.stringify(made.body));
    const folderId = (made.body["data"] as { folder: { folderId: string } }).folder.folderId;
    const changed = await post("/v1/files/folder/settings", { folderId, label: "restricted" });
    assert.equal(changed.status, 200, JSON.stringify(changed.body));
    const resource = d.db!.all("SELECT label FROM access_resources WHERE id = ?", folderId)[0] as
      | { label?: string }
      | undefined;
    assert.equal(resource?.label, "restricted", "the Files setting updates the Access source of truth");

    const bytes = Buffer.alloc(2 * 1024 * 1024, 0x5a);
    const slot = await post("/v1/files/upload_url", { size: bytes.length });
    assert.equal(slot.status, 200, JSON.stringify(slot.body));
    const upload = slot.body["data"] as { blobId: string; url: string };
    const token = new URL(upload.url, "http://vyred").searchParams.get("token");
    assert.ok(token);
    await d.hooks!.call("files.put_upload", { blobId: upload.blobId, token, base64: bytes.toString("base64") });
    const madeLarge = await post("/v1/files/create", {
      idempotencyKey: "personal-large-file",
      folderId,
      name: "dl.bin",
      content: { blobId: upload.blobId },
    });
    assert.equal(madeLarge.status, 200, JSON.stringify(madeLarge.body));
    assert.equal((madeLarge.body["data"] as { file: { size: number } }).file.size, bytes.length);

    // a file over 25 MB: piece by piece over the same address an app uses, one piece sent twice as after a lost answer
    const big = Buffer.alloc(27 * 1024 * 1024 + 3, 0x21);
    for (let at = 0; at < big.length; at += 1_000_003) big[at] = at % 251;
    const bigSlot = await post("/v1/files/upload_url", { size: big.length });
    assert.equal(bigSlot.status, 200, JSON.stringify(bigSlot.body));
    const bigUp = bigSlot.body["data"] as { blobId: string; url: string };
    const put = async (n: number, auth = `Bearer ${OWNER_TOKEN}`): Promise<number> =>
      (
        await fetch(`${d.url}${bigUp.url}&part=${n}`, {
          method: "PUT",
          headers: { authorization: auth },
          body: big.subarray(n * PART_BYTES, (n + 1) * PART_BYTES),
          signal: AbortSignal.timeout(30_000),
        })
      ).status;
    assert.equal(await put(0, "Bearer nobody"), 401, "every piece asks who is sending");
    for (let n = 0; n < Math.ceil(big.length / PART_BYTES); n++) assert.equal(await put(n), 200, `piece ${n}`);
    assert.equal(await put(3), 200, "a piece sent again is taken");
    const madeBig = await post("/v1/files/create", { idempotencyKey: "personal-big-file", folderId, name: "big.bin", content: { blobId: bigUp.blobId } });
    assert.equal(madeBig.status, 200, JSON.stringify(madeBig.body));
    const fileId = (madeBig.body["data"] as { file: { fileId: string; size: number } }).file.fileId;
    const got: Buffer[] = [];
    for (let at = 0; at < big.length; at += PART_BYTES) {
      const read = await post("/v1/files/read", { fileId, as: "base64", offset: at, length: PART_BYTES });
      assert.equal(read.status, 200, JSON.stringify(read.body).slice(0, 300));
      got.push(Buffer.from((read.body["data"] as { base64: string }).base64, "base64"));
    }
    assert.ok(Buffer.concat(got).equals(big), "it comes back as it was sent");
    const pieces = (): number => Number((d.db!.all("SELECT COUNT(*) AS n FROM files_blob_part")[0] as { n: number }).n);
    assert.equal(pieces(), 7);
    assert.equal((await post("/v1/files/delete", { fileId })).status, 200);
    const purged = await post("/v1/files/purge", { fileId });
    assert.equal(purged.status, 200, JSON.stringify(purged.body));
    assert.equal(pieces(), 0, "deleting for good removes the pieces");
  } finally {
    await d.stop();
  }
});
