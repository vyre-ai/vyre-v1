// The license's places through the real daemon: HTTP in, the real door, real accounts. It fails when the check at joining is taken out.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { bootCore, CORE_SPACE } from "../../fixtures/seed/core/index.ts";
import { startDaemon } from "../src/daemon/daemon.ts";
import { loadConfig } from "../src/daemon/config.ts";
import { fakePlatform } from "../src/platform/index.ts";
import { ed25519Pair } from "../../kernel/src/seal/index.ts";
import { DAY_MS, LICENSE_DAYS, encodeLicense, signLicense } from "../../kernel/src/license/file.ts";

const vyre = ed25519Pair();
type Send = NonNullable<NonNullable<Parameters<typeof startDaemon>[0]["license"]>["send"]>;

/** A seeded data folder. The real daemon can be started on it, stopped, and started again. */
function seeded(): string {
  const core = bootCore();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-daemon-license-"));
  core.store.db.exec("PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode = DELETE");
  fs.copyFileSync(core.file, path.join(dir, "events.db"));
  core.close();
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

test("a license's places: an open invite holds one until it is used, cancelled or runs out, and nobody already in is put out", { timeout: 120_000 }, async () => {
  const dir = seeded();
  let clock = 1_760_000_000_000;
  const { daemon, call } = await boot(dir, () => clock, async () => Promise.reject(new Error("offline")));
  const json = async <T,>(res: Response): Promise<T> => ((await res.json()) as { data: T }).data;
  let n = 0;
  const create = (role = "rol_member") => call("/v1/members/invites/create", { role, idempotencyKey: `hold${++n}` });
  const idOf = async (res: Response): Promise<string> => {
    assert.equal(res.status, 200, await res.clone().text());
    return (await json<{ invite: { id: string } }>(res)).invite.id;
  };
  const cancel = async (inviteId: string) => assert.equal((await call("/v1/members/invites/revoke", { inviteId, idempotencyKey: `cancel${++n}` })).status, 200);
  const refused = async (res: Response) => {
    assert.equal(res.status, 403, await res.clone().text());
    return ((await res.json()) as { error: { message: string } }).error.message;
  };
  try {
    const { spaceKey } = await json<{ spaceKey: string }>(await call("/v1/license/status"));
    const install = async (seats: number) => {
      const file = encodeLicense(signLicense({ id: "lic_1", space: "spc_a", customer: "Acme", seats, features: [], issuedAt: clock, expiresAt: clock + LICENSE_DAYS * DAY_MS, spaceKey }, vyre.seed));
      assert.equal((await call("/v1/license/install", { file })).status, 200);
    };
    let full = 0;
    for (let seats = 1; full === 0 && seats < 40; seats++) {
      await install(seats);
      const res = await create();
      if (res.status === 200) {
        await cancel(await idOf(res));
        full = seats - 1;
      }
    }
    assert.ok(full >= 1, "somebody is in the Space already");
    await install(full + 1);

    const open = await idOf(await create());
    assert.match(await refused(await create()), new RegExp(`^${full + 1} of ${full + 1} places are taken, open invites included`));
    assert.equal((await create("rol_guest")).status, 200, "a guest holds nothing");

    await cancel(open);
    const second = await idOf(await create());
    await refused(await create());

    clock += 8 * DAY_MS;
    const third = await idOf(await create());
    const back = await call("/v1/members/invites/extend", { inviteId: second, expiresInDays: 7, idempotencyKey: `extend${++n}` });
    assert.match(await refused(back), /places are taken/, "an invite that ran out cannot be brought back into a full Space");
    assert.equal((await call("/v1/members/invites/extend", { inviteId: third, expiresInDays: 9, idempotencyKey: `extend${++n}` })).status, 200, "an invite that holds its place can be extended");

    await cancel(third);
    const count = async () => (await json<{ total: number }>(await call("/v1/members/list"))).total;
    const before = await count();
    await install(1);
    await refused(await create());
    assert.equal(await count(), before, "fewer places put nobody out");
  } finally {
    await daemon.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a license's places: accepting takes one, two at once cannot share the last, a guest takes none", { timeout: 120_000 }, async () => {
  const dir = seeded();
  const clock = 1_760_000_000_000;
  const { daemon, call } = await boot(dir, () => clock, async () => Promise.reject(new Error("offline")));
  const data = async <T,>(res: Response): Promise<T> => ((await res.json()) as { data: T }).data;
  let n = 0;
  const invite = async (role: string): Promise<string> => {
    const res = await call("/v1/members/invites/create", { role, idempotencyKey: `inv${++n}` });
    assert.equal(res.status, 200, await res.clone().text());
    return decodeURIComponent(new URL((await data<{ link: string }>(res)).link).pathname.split("/").pop()!);
  };
  const accept = (code: string, username: string) =>
    fetch(`${daemon.url}/v1/members/accept`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code, username, password: "correct horse battery 9", deviceName: "phone", deviceClass: "phone", keys: { personKeyByPassword: "cGVyc29uLWJ5LXBhc3N3b3Jk", publicKey: "cHVibGljLWtleQ==", privateKeyWrapped: "cHJpdmF0ZS13cmFwcGVk", spaceKeys: [{ epoch: 1, wrapped: "c3BhY2Uta2V5LTE=" }] } }),
    });
  const refusal = async (res: Response) => ((await res.json()) as { error: { code: string; message: string } }).error;
  try {
    const { spaceKey } = await data<{ spaceKey: string }>(await call("/v1/license/status"));
    const install = async (seats: number) => {
      const file = encodeLicense(signLicense({ id: "lic_1", space: "spc_a", customer: "Acme", seats, features: [], issuedAt: clock, expiresAt: clock + LICENSE_DAYS * DAY_MS, spaceKey }, vyre.seed));
      assert.equal((await call("/v1/license/install", { file })).status, 200);
    };
    // how many are in already: the smallest license that still lets one more be invited, less one
    let already = 0;
    for (let seats = 1; already === 0 && seats < 40; seats++) {
      await install(seats);
      if ((await call("/v1/members/invites/create", { role: "rol_member", idempotencyKey: `probe${seats}` })).status === 200) already = seats - 1;
    }
    assert.ok(already >= 1, "somebody is in the Space already");
    // three invites go out while there is room for them, then the places are cut to one: joining still holds the number
    await install(already + 4);

    const [first, second, third] = [await invite("rol_member"), await invite("rol_member"), await invite("rol_member")];
    await install(already + 1);
    const both = await Promise.all([accept(first, "ana"), accept(second, "ben")]);
    assert.deepEqual(both.map((r) => r.status).sort(), [200, 403], "one place, two newcomers: one gets it");
    const no = await refusal(both.find((r) => r.status === 403)!);
    assert.equal(no.code, "permission.limit");
    assert.match(no.message, /no free place/);
    assert.equal((await accept(third, "cat")).status, 403, "full is full");

    const more = await call("/v1/members/invites/create", { role: "rol_member", idempotencyKey: "late" });
    assert.equal(more.status, 403);
    assert.match((await refusal(more)).message, new RegExp(`^${already + 1} of ${already + 1} places are taken`));

    for (const open of (await data<{ invites: { id: string; state: string }[] }>(await call("/v1/members/invites/list"))).invites.filter((i) => i.state === "open"))
      assert.equal((await call("/v1/members/invites/revoke", { inviteId: open.id, idempotencyKey: `cancel${++n}` })).status, 200);
    const guest = await invite("rol_guest");
    await install(already + 2);
    const last = await invite("rol_member");
    assert.equal((await accept(last, "dan")).status, 200, "a place was added");
    const came = await accept(guest, "gus");
    assert.equal(came.status, 200, "a guest takes no place");
    const told = await came.clone().text();
    const gus = ((await came.json()) as { data: { personId: string } }).data?.personId ?? assert.fail(told);
    const promote = () => call("/v1/access/roles/assign", { subject: { kind: "person", id: gus }, roleId: "rol_member", idempotencyKey: `promote${++n}` });
    const held = await promote();
    assert.equal(held.status, 403, "a guest made a member needs a place");
    assert.equal((await refusal(held)).code, "permission.limit");
    await install(already + 3);
    assert.equal((await promote()).status, 200, "a place was added");
  } finally {
    await daemon.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
