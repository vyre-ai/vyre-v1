// The license places tests drive the real daemon over HTTP with real accounts. What they share is here.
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

export const SPACE = CORE_SPACE;
const vyre = ed25519Pair();
const CLOCK = 1_760_000_000_000;

export interface Answer {
  status: number;
  code: string | undefined;
  text: string;
  data: Record<string, unknown>;
}

export interface PlacesHost {
  post(cap: string, body?: Record<string, unknown>): Promise<Answer>;
  /** post as somebody other than the owner */
  as(personId: string, cap: string, body: Record<string, unknown>): Promise<Answer>;
  /** post that must succeed */
  ok(cap: string, body?: Record<string, unknown>): Promise<Record<string, unknown>>;
  /** how many places the license covers from now on */
  install(seats: number): Promise<void>;
  /** places held now, open invites included. It changes the license to find out, so install() again after. */
  used(): Promise<number>;
  invite(role: string): Promise<string>;
  accept(code: string): Promise<Answer>;
  /** invite and accept: a new person with that role. Takes a place unless the role is Guest. */
  join(role: string): Promise<string>;
  stop(): Promise<void>;
}

async function answer(res: Response): Promise<Answer> {
  const text = await res.text();
  const body = JSON.parse(text) as { data?: Record<string, unknown>; error?: { code?: string } };
  return { status: res.status, code: body.error?.code, text, data: body.data ?? {} };
}

export async function placesHost(): Promise<PlacesHost> {
  const core = bootCore();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-daemon-places-"));
  core.store.db.exec("PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode = DELETE");
  fs.copyFileSync(core.file, path.join(dir, "events.db"));
  core.close();
  let token = "";
  const daemon = await startDaemon({
    config: loadConfig(["--data-dir", dir, "--port", "0"], {}, "1.0.0-test"),
    now: () => CLOCK,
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
    fetch: async () => ({ ok: true, status: 200, headers: { get: () => null }, text: async () => `{"apps":{"http":{}}}` }),
    session: (headers) => (headers["authorization"] !== `Bearer ${token}` ? null : { space: CORE_SPACE, principal: { kind: "person" as const, id: String(headers["x-test-person"] ?? "usr_olivia") }, device: "test-device" }),
    license: { build: { kind: "development", vyreKey: vyre.pub }, send: async () => Promise.reject(new Error("offline")), env: {} },
    intervals: { fast: 3_600_000, slow: 3_600_000, encryption: 3_600_000, commands: 3_600_000, tick: 3_600_000 },
  });
  token = daemon.token;
  let n = 0;
  const send = async (who: string | null, cap: string, body: Record<string, unknown>): Promise<Answer> =>
    answer(
      await fetch(`${daemon.url}/v1/${cap.replaceAll(".", "/")}`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...(who ? { "x-test-person": who } : {}) },
        body: JSON.stringify(body),
      }),
    );
  const post = (cap: string, body: Record<string, unknown> = {}): Promise<Answer> => send(null, cap, body);
  const ok = async (cap: string, body: Record<string, unknown> = {}): Promise<Record<string, unknown>> => {
    const a = await post(cap, body);
    assert.equal(a.status, 200, `${cap}: ${a.text}`);
    return a.data;
  };
  const spaceKey = String((await ok("license.status"))["spaceKey"]);
  const install = async (seats: number): Promise<void> => {
    const file = encodeLicense(signLicense({ id: "lic_1", space: "spc_a", customer: "Acme", seats, features: [], issuedAt: CLOCK, expiresAt: CLOCK + LICENSE_DAYS * DAY_MS, spaceKey }, vyre.seed));
    await ok("license.install", { file });
  };
  const invite = async (role: string): Promise<string> => {
    const data = await ok("members.invites.create", { role, idempotencyKey: `inv${++n}` });
    return decodeURIComponent(new URL(String(data["link"])).pathname.split("/").pop()!);
  };
  const accept = async (code: string): Promise<Answer> =>
    answer(
      await fetch(`${daemon.url}/v1/members/accept`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code, username: `user${++n}`, password: "correct horse battery 9", deviceName: "phone", deviceClass: "phone", keys: { personKeyByPassword: "cGVyc29uLWJ5LXBhc3N3b3Jk", publicKey: "cHVibGljLWtleQ==", privateKeyWrapped: "cHJpdmF0ZS13cmFwcGVk", spaceKeys: [{ epoch: 1, wrapped: "c3BhY2Uta2V5LTE=" }] } }),
      }),
    );
  return {
    post,
    as: send,
    ok,
    install,
    invite,
    accept,
    used: async () => {
      for (let seats = 1; seats < 40; seats++) {
        await install(seats);
        const a = await post("members.invites.create", { role: "rol_member", idempotencyKey: `probe${++n}` });
        if (a.status !== 200) continue;
        await ok("members.invites.revoke", { inviteId: (a.data["invite"] as { id: string }).id, idempotencyKey: `unprobe${n}` });
        return seats - 1;
      }
      return assert.fail("no number of places let one more be invited");
    },
    join: async (role) => {
      const a = await accept(await invite(role));
      assert.equal(a.status, 200, a.text);
      return String(a.data["personId"]);
    },
    stop: async () => {
      await daemon.stop();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

let key = 0;
export const k = (): string => `w${++key}`;
export const space = { type: "space", id: SPACE };
export const person = (id: string) => ({ kind: "person", id });
export const groupRef = (id: string) => ({ kind: "group", id });

export const assign = (h: PlacesHost, subject: { kind: string; id: string }, roleId: string): Promise<Answer> => h.post("access.roles.assign", { subject, roleId, idempotencyKey: k() });
export const group = async (h: PlacesHost, members: string[] = []): Promise<string> =>
  ((await h.ok("access.groups.create", { name: `group ${k()}`, members: members.map(person), idempotencyKey: k() }))["group"] as { id: string }).id;
export const refused = (a: Answer, what: string): void => {
  assert.equal(a.status, 403, `${what}: ${a.text}`);
  assert.equal(a.code, "permission.limit", `${what}: ${a.text}`);
};
export const done = (a: Answer, what: string): void => assert.equal(a.status, 200, `${what}: ${a.text}`);
/** every place taken, none to spare */
export const fill = async (h: PlacesHost): Promise<number> => {
  const used = await h.used();
  await h.install(used);
  return used;
};
export const guests = async (h: PlacesHost, count: number): Promise<string[]> => {
  await h.install(30);
  const out: string[] = [];
  for (let i = 0; i < count; i++) out.push(await h.join("rol_guest"));
  return out;
};
export const members = async (h: PlacesHost, count: number): Promise<string[]> => {
  await h.install(30);
  const out: string[] = [];
  for (let i = 0; i < count; i++) out.push(await h.join("rol_member"));
  return out;
};

export async function withHost(work: (h: PlacesHost) => Promise<void>): Promise<void> {
  const h = await placesHost();
  try {
    await work(h);
  } finally {
    await h.stop();
  }
}
