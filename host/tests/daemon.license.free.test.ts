// One person on their own computer, through a booted daemon that never reaches Vyre: everything works without a license, a second person needs one.
// Taking `free` out of the daemon, or the refusal out of a way in, fails this.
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
import { DAY_MS, LICENSE_DAYS, encodeLicense, signLicense } from "../../kernel/src/license/file.ts";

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
async function boot(dir: string, clock: () => number, system: "darwin" | "linux" = "darwin"): Promise<Daemon> {
  return startDaemon({
    config: loadConfig(["--data-dir", dir, "--port", "0", "--space", "spc_lic", "--space-name", "Space", "--space-kind", "team"], {}, "2.0.0"),
    codeRoot: CODE_ROOT,
    now: clock,
    platform: fakePlatform({
      os: system,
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

const device = { deviceName: "Mac", deviceClass: "desktop" };
const claim = async (d: Daemon): Promise<void> => {
  const code = decodeURIComponent(new URL(d.claim!.url).pathname.split("/").pop() ?? "");
  assert.equal((await call(d, null, "identity.claim_owner", { code, spaceId: "spc_lic", username: "dana", displayName: "Dana Reyes", password: PASSWORD, ...device, keys: KEYS })).status, 200);
};
const signIn = async (d: Daemon): Promise<string> =>
  pick<string>((await call(d, null, "identity.sign_in", { username: "dana", password: PASSWORD, ...device })).data, "session", "token");
let n = 0;
const key = () => `free-${++n}`;
const why = (r: Reply): [number, string] => [r.status, pick<{ code?: string } | undefined>(r.data, "error")?.code ?? ""];
const REFUSED = [403, "permission.license_required"];

test("one person on their own computer: no license, no sentence, also after a year and a restart; a second person needs one", { timeout: 110_000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-license-one-"));
  let clock = Date.now();
  let d = await boot(dir, () => clock);
  try {
    await claim(d);
    let token = await signIn(d);
    const state = async () => { const s = (await call(d, token, "license.status", {})).data as { state: string; notice?: string | null }; return [s.state, s.notice ?? null]; };
    const me = pick<string>((await call(d, token, "identity.whoami", {})).data, "principal", "id");
    const work = async () => why(await call(d, token, "tasks.create", { title: "Work", assigned: { kind: "person", id: me }, idempotencyKey: key() }));
    const invite = (role: string) => call(d, token, "members.invites.create", { role, idempotencyKey: key() });
    assert.deepEqual([await state(), await work()], [["free", null], [200, ""]]);

    clock += 366 * DAY_MS;
    await d.stop();
    d = await boot(dir, () => clock);
    token = await signIn(d);
    assert.deepEqual([await state(), await work()], [["free", null], [200, ""]]);

    for (const role of ["rol_member", "rol_guest"]) assert.deepEqual(why(await invite(role)), REFUSED, role);
    assert.match(JSON.stringify((await invite("rol_member")).data), /free for one person on their own computer/);

    for (const cap of ["network.peer_server_code", "network.my_computer_code", "network.server_join_code"]) assert.deepEqual(why(await call(d, token, cap, { idempotencyKey: key() })), REFUSED, cap);

    // with a license a second one comes in
    const spaceKey = pick<string>((await call(d, token, "license.status", {})).data, "spaceKey");
    const file = encodeLicense(signLicense({ id: "lic_1", space: "spc_lic", customer: "Acme", seats: 5, features: [], issuedAt: clock, expiresAt: clock + LICENSE_DAYS * DAY_MS, spaceKey }, vyre.seed));
    assert.equal((await call(d, token, "license.install", { file })).status, 200);
    const codes: string[] = [];
    for (const role of ["rol_guest", "rol_member"]) codes.push(decodeURIComponent(new URL(pick<string>((await invite(role)).data, "link")).pathname.split("/").pop()!));
    const accept = (code: string, username: string) => call(d, null, "members.accept", { code, username, password: PASSWORD, deviceName: "phone", deviceClass: "phone", keys: KEYS });
    const guest = await accept(codes[0]!, "gina");
    assert.equal(guest.status, 200, JSON.stringify(guest.data));
    const gina = pick<string>(guest.data, "personId");

    // it runs out while a second person is here
    clock += 60 * DAY_MS;
    await d.stop();
    d = await boot(dir, () => clock);
    token = await signIn(d);
    assert.deepEqual([(await state())[0], await work()], ["lapsed", REFUSED], "a guest is a second person");

    // and that person goes: free again, and nobody comes in by an old invite or by being let back
    const gone = await call(d, token, "members.suspend", { personId: gina, idempotencyKey: key() });
    assert.equal(gone.status, 200, JSON.stringify(gone.data));
    assert.deepEqual([await state(), await work()], [["free", null], [200, ""]]);
    assert.deepEqual(why(await call(d, token, "members.reactivate", { personId: gina, idempotencyKey: key() })), REFUSED);
    assert.notEqual((await accept(codes[1]!, "mark")).status, 200);
    assert.deepEqual(await state(), ["free", null]);
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("in the 14 extra days one person alone may still invite, and who was invited still gets in", { timeout: 110_000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-license-extra-"));
  let clock = Date.now();
  let d = await boot(dir, () => clock);
  try {
    await claim(d);
    let token = await signIn(d);
    const status = async () => (await call(d, token, "license.status", {})).data as { state: string; notice?: string; spaceKey: string };
    const file = encodeLicense(signLicense({ id: "lic_1", space: "spc_lic", customer: "Acme", seats: 5, features: [], issuedAt: clock, expiresAt: clock + LICENSE_DAYS * DAY_MS, spaceKey: (await status()).spaceKey }, vyre.seed));
    assert.equal((await call(d, token, "license.install", { file })).status, 200);
    clock += (LICENSE_DAYS - 2) * DAY_MS;
    await d.stop();
    d = await boot(dir, () => clock);
    token = await signIn(d);
    const invite = async () => call(d, token, "members.invites.create", { role: "rol_member", idempotencyKey: key() });
    const before = await invite();
    clock += 5 * DAY_MS;
    await d.stop();
    d = await boot(dir, () => clock);
    token = await signIn(d);
    assert.equal((await status()).state, "grace");
    assert.match((await status()).notice ?? "", /still invite people for 11 more days/);
    assert.equal((await invite()).status, 200);
    const code = decodeURIComponent(new URL(pick<string>(before.data, "link")).pathname.split("/").pop()!);
    const came = await call(d, null, "members.accept", { code, username: "mark", password: PASSWORD, deviceName: "phone", deviceClass: "phone", keys: KEYS });
    assert.equal(came.status, 200, JSON.stringify(came.data));
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the same person on a server needs a license", { timeout: 60_000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-license-srv-"));
  const d = await boot(dir, Date.now, "linux");
  try {
    await claim(d);
    assert.equal(pick<string>((await call(d, await signIn(d), "license.status", {})).data, "state"), "none");
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
