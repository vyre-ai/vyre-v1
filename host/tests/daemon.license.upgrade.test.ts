// A Space that comes from Vyre 1, through a booted daemon: 30 days without a code, told to the owner, one reminder, once only.
// Taking recordOrigin or remindUpgrade out of the daemon fails this test.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fakePlatform } from "../src/platform/index.ts";
import type { FetchFn } from "../src/platform/probes.ts";
import { loadConfig } from "../src/daemon/config.ts";
import { CODE_ROOT, startDaemon } from "../src/daemon/daemon.ts";
import type { Daemon } from "../src/daemon/daemon.ts";
import { ed25519Pair } from "../../kernel/src/seal/index.ts";
import { DAY_MS } from "../../kernel/src/license/file.ts";

const caddyFetch: FetchFn = () =>
  Promise.resolve({ ok: true, status: 200, headers: { get: () => null }, text: () => Promise.resolve('{"apps":{"http":{}}}') });
const KEYS = {
  personKeyByPassword: "cGVyc29uLWJ5LXBhc3N3b3Jk",
  publicKey: "cHVibGljLWtleQ==",
  privateKeyWrapped: "cHJpdmF0ZS13cmFwcGVk",
  spaceKeys: [{ epoch: 1, wrapped: "c3BhY2Uta2V5LTE=" }],
};
const PASSWORD = "correct horse battery staple 9";
const vyre = ed25519Pair();

type Reply = { status: number; data: unknown };
/** One value out of a reply, by path, as the type the caller expects: the reply is JSON from the daemon. */
const pick = <T>(o: unknown, ...path: string[]): T => path.reduce<unknown>((a, k) => (a as Record<string, unknown>)[k], o) as T;
async function call(d: Daemon, token: string | null, cap: string, input: unknown): Promise<Reply> {
  const r = await fetch(`${d.url}/v1/${cap.replaceAll(".", "/")}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(input),
  });
  const body = (await r.json()) as { data?: unknown; error?: unknown };
  return { status: r.status, data: body.data ?? body };
}
async function waitFor<T>(f: () => Promise<T | null>, ms = 30_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await f();
    if (v !== null) return v;
    if (Date.now() > end) throw new Error("waitFor: it never happened");
    await new Promise<void>((r) => setTimeout(r, 200));
  }
}

async function boot(dir: string, clock: () => number): Promise<Daemon> {
  return startDaemon({
    config: loadConfig(["--data-dir", dir, "--port", "0", "--space", "spc_lic", "--space-name", "Space", "--space-kind", "team"], {}, "2.0.0"),
    codeRoot: CODE_ROOT,
    now: clock,
    platform: fakePlatform({
      os: "linux",
      hostname: "lic-up",
      free: 80e9,
      commands: {
        [`findmnt -n -o SOURCE --target ${dir}`]: { stdout: "/dev/mapper/vyre\n" },
        "lsblk -s -n -o TYPE /dev/mapper/vyre": { stdout: "crypt\ndisk\n" },
        "docker info --format {{.ServerVersion}}": { stdout: "27.1.1\n" },
      },
    }),
    fetch: caddyFetch,
    intervals: { fast: 3_600_000, slow: 3_600_000, encryption: 3_600_000, commands: 3_600_000, hooks: 3_600_000 },
    license: { build: { kind: "development", vyreKey: vyre.pub }, send: async () => Promise.reject(new Error("offline")), env: {} },
  });
}

/** What a folder that Vyre 1 left looks like to this release: no format mark, no license file, no record of the first start. */
function asVyre1Left(dir: string): void {
  fs.rmSync(path.join(dir, "data-format"), { force: true });
  fs.rmSync(path.join(dir, "license.json"), { force: true });
  const db = new DatabaseSync(path.join(dir, "modules.db"));
  db.prepare(`DELETE FROM host_passes WHERE "key" = ?`).run("license:origin");
  db.close();
}

const device = { deviceName: "Mac", deviceClass: "desktop" };
const signIn = async (d: Daemon): Promise<string> =>
  pick<string>((await call(d, null, "identity.sign_in", { username: "dana", password: PASSWORD, ...device })).data, "session", "token");
type Status = { state: string; notice?: string; graceDaysLeft?: number };
const status = async (d: Daemon, token: string) => (await call(d, token, "license.status", {})).data as Status;
const notices = async (d: Daemon, token: string) =>
  (pick<Array<{ kind: string; title?: string; actions?: unknown[] }>>((await call(d, token, "notifications.list", {})).data, "notifications") ?? []).filter((n) => /license code/.test(n.title ?? ""));

test("a Space upgraded from Vyre 1 works for 30 days, the owner is reminded once, and a later upgrade gives no new days", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-license-up-"));
  let clock = Date.now();
  const now = () => clock;
  let d = await boot(dir, now);
  try {
    const code = decodeURIComponent(new URL(d.claim!.url).pathname.split("/").pop() ?? "");
    const claimed = await call(d, null, "identity.claim_owner", { code, spaceId: "spc_lic", username: "dana", displayName: "Dana Reyes", password: PASSWORD, ...device, keys: KEYS });
    assert.equal(claimed.status, 200);
    assert.equal((await status(d, await signIn(d))).state, "none", "a new Space gets no days");

    await d.stop();
    asVyre1Left(dir);
    d = await boot(dir, now);
    let token = await signIn(d);
    const up = await status(d, token);
    assert.equal(up.state, "grace");
    assert.equal(up.graceDaysLeft, 30);
    assert.match(up.notice ?? "", /came from Vyre 1.*Settings, under General/);
    const me = pick<string>((await call(d, token, "identity.whoami", {})).data, "principal", "id");
    const mine = { kind: "person", id: me };
    const task = await call(d, token, "tasks.create", { title: "After the upgrade", assigned: mine, idempotencyKey: "up-1" });
    assert.equal(task.status, 200, JSON.stringify(task.data));
    assert.equal((await notices(d, token)).length, 0, "not told again before the last week");

    // day 24: the next start tells the owner, once
    clock += 24 * DAY_MS;
    for (let i = 0; i < 2; i++) {
      await d.stop();
      d = await boot(dir, now);
    }
    token = await signIn(d);
    const told = await waitFor(async () => {
      await d.hooks?.pump?.();
      const n = await notices(d, token);
      return n.length > 0 ? n : null;
    });
    assert.equal(told.length, 1, JSON.stringify(told));
    assert.deepEqual(told[0]?.actions ?? [], [], "no button: the only one it had led to the computers list");

    // wound back to Vyre 1 by the steps in RESTORE.txt (the license file stays) and upgraded again, after the end
    clock += 10 * DAY_MS;
    await d.stop();
    fs.rmSync(path.join(dir, "data-format"), { force: true });
    d = await boot(dir, now);
    token = await signIn(d);
    assert.equal((await status(d, token)).state, "none");
    const refused = await call(d, token, "tasks.create", { title: "Too late", assigned: mine, idempotencyKey: "up-2" });
    assert.notEqual(refused.status, 200, JSON.stringify(refused.data));

    // with no license the owner can still erase what is held about somebody
    const found = await call(d, token, "governance.erase.find", { subject: { email: "pat@client.example" } });
    assert.equal(found.status, 200, JSON.stringify(found.data));
    const erased = await call(d, token, "governance.erase.apply", { findingId: pick<string>(found.data, "findingId"), include: ["records"], idempotencyKey: "up-erase" });
    assert.equal(erased.status, 200, JSON.stringify(erased.data));
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
