// The license through the real daemon: HTTP in, the real door, the real keeper and Settings calls. A fresh Space with no license
// can read, sign in territory stays open and license calls work; other work is refused; a license file installed through Settings
// starts work; when it lapses work stops again while reading keeps going.
import { markDataFormat } from "../src/daemon/upgrade-backup.ts";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { bootCore, CORE_SPACE } from "../../fixtures/seed/core/index.ts";
import { startDaemon } from "../src/daemon/daemon.ts";
import { loadConfig } from "../src/daemon/config.ts";
import { fakePlatform } from "../src/platform/index.ts";
import type { CapabilityDef } from "../../packages/contracts/src/types.ts";
import { ed25519Pair } from "../../kernel/src/seal/index.ts";
import { DAY_MS, GRACE_DAYS, LICENSE_DAYS, encodeLicense, signLicense } from "../../kernel/src/license/file.ts";

const vyre = ed25519Pair();
// Work that runs, so the rule has something to refuse that a person's own edits are not.
const workCap = {
  name: "tasks.example_run", v: 1, summary: "Starts work", permission: null, level: "view", resource: { type: "space" }, effects: "write",
  idempotency: "natural", risk: "low", audit: "always", emits: [], input: {}, output: {}, examples: [], errors: [], surfaces: {},
} as unknown as CapabilityDef;

type Send = NonNullable<NonNullable<Parameters<typeof startDaemon>[0]["license"]>["send"]>;

/** A seeded data folder. The real daemon can be started on it, stopped, and started again. */
async function seeded(): Promise<string> {
  const core = bootCore();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-daemon-license-"));
  core.store.db.exec("PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode = DELETE");
  fs.copyFileSync(core.file, path.join(dir, "events.db"));
  core.close();
  // a folder with a Space and no mark reads as one that Vyre 1 left, which has 30 days without a code
  await markDataFormat(dir, Date.now());
  return dir;
}

async function boot(dir: string, now: () => number, send: Send): Promise<{ daemon: Awaited<ReturnType<typeof startDaemon>>; call: (endpoint: string, body?: unknown) => Promise<Response> }> {
  let token = "";
  const daemon = await startDaemon({
    config: loadConfig(["--data-dir", dir, "--port", "0"], {}, "1.0.0-test"),
    now,
    platform: fakePlatform({
      os: "linux",
      hostname: "license-test",
      free: 80e9,
      commands: {
        [`findmnt -n -o SOURCE --target ${dir}`]: { stdout: "/dev/mapper/vyre\n" },
        "lsblk -s -n -o TYPE /dev/mapper/vyre": { stdout: "crypt\ndisk\n" },
        "docker info --format {{.ServerVersion}}": { stdout: "27.1.1\n" },
      },
    }),
    fetch: async () => ({ ok: true, status: 200, headers: { get: () => null }, text: async () => '{"apps":{"http":{}}}' }),
    session: (headers) =>
      headers["authorization"] !== `Bearer ${token}`
        ? null
        : { space: CORE_SPACE, principal: { kind: "person" as const, id: "usr_olivia" }, device: "test-device" },
    extra: {
      caps: [workCap],
      routes: [{ method: "POST", path: "/v1/example/run", cap: workCap.name, v: 1, effects: "write" }],
      events: [],
      handlers: { [workCap.name]: () => ({ ok: true }) },
    },
    license: { build: { kind: "development", vyreKey: vyre.pub }, send, env: {} },
    intervals: { fast: 3_600_000, slow: 3_600_000, encryption: 3_600_000, commands: 3_600_000, tick: 3_600_000 },
  });
  token = daemon.token;
  const call = (endpoint: string, body: unknown = {}) =>
    fetch(`${daemon.url}${endpoint}`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  return { daemon, call };
}

test("a Space with no license reads and activates; with one it works; when it lapses work stops and reads stay", async () => {
  const dir = await seeded();
  let clock = 1_760_000_000_000;
  const { daemon, call } = await boot(dir, () => clock, async () => Promise.reject(new Error("offline")));
  let n = 0;
  const makeRole = () => call("/v1/example/run", { idempotencyKey: `k${++n}` });
  const ownEdit = () => call("/v1/access/roles/create", { name: `Role ${++n}`, cloneFrom: "rol_member", idempotencyKey: `k${n}` });
  try {
    const refused = await makeRole();
    assert.equal(refused.status, 403, "no license: work is refused");
    const body = (await refused.json()) as { error: { code: string; message: string } };
    assert.equal(body.error.code, "permission.license_required");
    assert.match(body.error.message, /no Vyre license yet/);
    assert.equal((await call("/v1/audit/list", {})).status, 200, "a read still works");
    assert.equal((await ownEdit()).status, 200, "a person's own edit goes on without a license");
    const st = (await (await call("/v1/license/status")).json()) as { data: { state: string; spaceKey: string; sends: string } };
    assert.equal(st.data.state, "none");
    assert.match(st.data.sends, /only four things/);

    const file = (issuedAt: number) =>
      encodeLicense(
        signLicense(
          { id: "lic_1", space: "spc_a", customer: "Acme", seats: 5, features: [], issuedAt, expiresAt: issuedAt + LICENSE_DAYS * DAY_MS, spaceKey: st.data.spaceKey },
          vyre.seed,
        ),
      );
    const bad = await call("/v1/license/install", { file: "not a license" });
    assert.equal(bad.status, 422);
    assert.equal((await makeRole()).status, 403, "still refused");
    const ok = await call("/v1/license/install", { file: file(clock) });
    assert.equal(ok.status, 200, await ok.clone().text());
    assert.equal((await makeRole()).status, 200, "licensed: work starts");

    clock += (LICENSE_DAYS + GRACE_DAYS) * DAY_MS + 1000;
    assert.equal((await makeRole()).status, 403, "lapsed: work stops");
    assert.equal((await call("/v1/audit/list", {})).status, 200, "reads stay");
    const lapsed = (await (await call("/v1/license/status")).json()) as { data: { state: string; notice: string } };
    assert.equal(lapsed.data.state, "lapsed");
    assert.match(lapsed.data.notice, /read, export, edit and delete/);
    assert.equal((await call("/v1/license/install", { file: file(clock) })).status, 200, "renewing by file works when lapsed");
    assert.equal((await makeRole()).status, 200, "paying again resumes");
  } finally {
    await daemon.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a Space that is started again two days later renews at once, not after an hour of running", { timeout: 60_000 }, async () => {
  const dir = await seeded();
  let clock = 1_760_000_000_000;
  let renewed = (): void => {};
  const asked = new Promise<void>((done) => (renewed = done));
  const send: Send = async (route, req) => {
    if (route === "renew") renewed();
    const file = encodeLicense(
      signLicense(
        { id: "lic_1", space: "spc_a", customer: "Acme", seats: 5, features: [], issuedAt: clock, expiresAt: clock + LICENSE_DAYS * DAY_MS, spaceKey: req.spaceKey, nonce: req.nonce },
        vyre.seed,
      ),
    );
    return { kind: "license", file };
  };
  const first = await boot(dir, () => clock, send);
  const a = await first.call("/v1/license/activate", { code: "TEST-CODE-0123-4567", idempotencyKey: "a1" });
  assert.equal(a.status, 200, await a.clone().text());
  await first.daemon.stop();
  clock += 2 * DAY_MS;
  const again = await boot(dir, () => clock, send);
  try {
    // the test fails by its own time limit when nobody asks
    await asked;
  } finally {
    await again.daemon.stop();
  }
});
