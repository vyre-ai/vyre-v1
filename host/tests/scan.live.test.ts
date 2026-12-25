// Letting a phone in by a scan, on a running server over HTTP: the phone that was scanned with and confirmed is in with a sign-in of its own, and a computer that was signed out or removed since lets
// nobody in.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash, randomBytes } from "node:crypto";
import { fakePlatform } from "../src/platform/index.ts";
import { loadConfig } from "../src/daemon/config.ts";
import { CODE_ROOT, startDaemon } from "../src/daemon/daemon.ts";

const PASSWORD = "correct horse battery staple 9";
const KEYS = {
  personKeyByPassword: "cGVyc29uLWJ5LXBhc3N3b3Jk",
  publicKey: "cHVibGljLWtleQ==",
  privateKeyWrapped: "cHJpdmF0ZS13cmFwcGVk",
  spaceKeys: [{ epoch: 1, wrapped: "c3BhY2Uta2V5LTE=" }],
};
const MAC = { deviceName: "Mac", deviceClass: "desktop" };

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
test(
  "a phone gets in by a scan over HTTP, and never through a computer that is out",
  { timeout: 120_000 },
  async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-scan-"));
    const d = await startDaemon({
      config: loadConfig(
        ["--data-dir", dir, "--port", "0", "--space", "spc_scan", "--space-name", "Space", "--space-kind", "team"],
        {},
        "1.2.3",
      ),
      codeRoot: CODE_ROOT,
      platform: fakePlatform({
        os: "linux",
        hostname: "scan",
        free: 80e9,
        commands: {
          [`findmnt -n -o SOURCE --target ${dir}`]: { stdout: "/dev/mapper/vyre\n" },
          "lsblk -s -n -o TYPE /dev/mapper/vyre": { stdout: "crypt\ndisk\n" },
          "docker info --format {{.ServerVersion}}": { stdout: "27.1.1\n" },
        },
      }),
    });
    const call = async (cap: string, input: unknown, token?: string): Promise<{ status: number; data: Any }> => {
      const r = await fetch(`${d.url}/v1/${cap.replaceAll(".", "/")}`, {
        method: "POST",
        headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify(input),
      });
      const b = (await r.json()) as Any;
      return { status: r.status, data: b.data ?? b };
    };
    const ok = async (cap: string, input: unknown, token?: string): Promise<Any> => {
      const r = await call(cap, input, token);
      assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r.data).slice(0, 300)}`);
      return r.data;
    };
    try {
      const code = decodeURIComponent(new URL(d.claim!.url).pathname.split("/").pop() ?? "");
      await ok("identity.claim_owner", {
        code,
        spaceId: "spc_scan",
        username: "dana",
        displayName: "Dana Reyes",
        password: PASSWORD,
        ...MAC,
        keys: KEYS,
      });
      const signIn = async (): Promise<Any> =>
        (await ok("identity.sign_in", { username: "dana", password: PASSWORD, ...MAC })).session;
      const phone = () => {
        const verifier = randomBytes(32).toString("base64url");
        return { verifier, challenge: createHash("sha256").update(verifier).digest("hex") };
      };
      const mac = await signIn();

      const pic = await ok("identity.scan_start", {}, mac.token);
      const p = phone();
      const claimed = await ok("identity.scan_claim", {
        secret: pic.secret,
        challenge: p.challenge,
        deviceName: "Dana's iPhone",
      });
      assert.match(claimed.number, /^[1-9]\d$/);
      const seen = await ok("identity.scan_status", { scanId: pic.scanId }, mac.token);
      assert.deepEqual(
        [
          seen.state,
          seen.deviceName,
          JSON.stringify(seen).includes(claimed.number) && !String(seen.expiresAt).includes(claimed.number),
        ],
        ["claimed", "Dana's iPhone", false],
        "the computer is not told the number",
      );
      assert.notEqual(
        (await call("identity.scan_collect", { scanId: pic.scanId, verifier: p.verifier })).status,
        200,
        "nothing before the yes",
      );
      assert.notEqual(
        (await call("identity.scan_approve", { scanId: pic.scanId, number: claimed.number })).status,
        200,
        "the yes needs a sign-in",
      );
      assert.equal(
        (await ok("identity.scan_approve", { scanId: pic.scanId, number: claimed.number }, mac.token)).state,
        "approved",
      );
      assert.notEqual(
        (await call("identity.scan_collect", { scanId: pic.scanId, verifier: phone().verifier })).status,
        200,
        "another phone gets nothing",
      );
      const got = (await ok("identity.scan_collect", { scanId: pic.scanId, verifier: p.verifier })).session;
      assert.notEqual(got.deviceId, mac.deviceId);
      assert.equal((await ok("identity.whoami", {}, got.token)).name, "Dana Reyes");
      assert.notEqual(
        (await call("identity.scan_collect", { scanId: pic.scanId, verifier: p.verifier })).status,
        200,
        "once",
      );

      // a phone lets nothing in
      assert.equal((await call("identity.scan_start", {}, got.token)).status, 403);
      assert.equal(
        (await call("identity.pair_create", { purpose: "app", idempotencyKey: "scan-phone-code" }, got.token)).status,
        403,
      );
      // half an emoji somebody stored must not blank a whole list on the phone
      await ok("devices.rename", { deviceId: mac.deviceId, name: "Mac \ud83d" }, mac.token);
      const raw = await fetch(`${d.url}/v1/devices/mine`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${got.token}` },
        body: "{}",
      });
      const text = await raw.text();
      assert.ok(text.includes("Mac ") && !/\\ud[89a-f]/i.test(text), "only whole letters are sent");

      // the computer is taken off the list by the phone: the picture still on its screen, scanned and confirmed already, lets nobody in
      for (const [cap, input] of [
        ["devices.sessions.revoke", (s: Any) => ({ sessionId: s.sessionId ?? s.id })],
        ["devices.revoke", (s: Any) => ({ deviceId: s.deviceId })],
      ] as const) {
        const old = await signIn();
        const late = await ok("identity.scan_start", {}, old.token);
        const q = phone();
        const c = await ok("identity.scan_claim", { secret: late.secret, challenge: q.challenge, deviceName: "Phone" });
        assert.equal(
          (await ok("identity.scan_approve", { scanId: late.scanId, number: c.number }, old.token)).state,
          "approved",
        );
        await ok(cap, input(old), got.token);
        assert.notEqual(
          (await call("identity.scan_collect", { scanId: late.scanId, verifier: q.verifier })).status,
          200,
          cap,
        );
      }

      // a computer in the wrong hands let a phone in: removing the computer with its guests puts that phone out too, and leaves the others
      const own = await signIn();
      const before = await ok("devices.mine", {}, own.token);
      assert.equal(before.devices.find((x: Any) => x.id === got.deviceId).letInBy, mac.deviceId);
      await ok("devices.revoke", { deviceId: mac.deviceId, andLetIn: true }, own.token);
      assert.equal((await call("identity.whoami", {}, got.token)).status, 401);
      assert.equal((await call("identity.whoami", {}, mac.token)).status, 401);
      await ok("identity.whoami", {}, own.token);
    } finally {
      await d.stop();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  },
);
