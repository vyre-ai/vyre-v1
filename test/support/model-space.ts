// A booted team Space whose owner has an AI account: model turns are real, only the vendor is a local stand-in. For live tests that need a turn to run, cost money or be refused.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { vendor } from "../../fixtures/model-vendor.ts";
import { fakePlatform } from "../../host/src/platform/index.ts";
import { loadConfig } from "../../host/src/daemon/config.ts";
import { CODE_ROOT, startDaemon } from "../../host/src/daemon/daemon.ts";
import type { Daemon } from "../../host/src/daemon/daemon.ts";
import { until } from "./mail-world.ts";
import { ownAgent } from "../../fixtures/own-agent.ts";

export type Who = { name: string; id: string; token: string };
export type Task = { id: string; title: string; kind: string; state: string; summary?: string; why?: string; assigned?: unknown; approver?: unknown; reviewer?: unknown; responsible?: unknown; blocks?: unknown; workingNotes?: Record<string, string> };
/** the fields this file reads from the daemon's answers */
export type Data = { task: Task; tasks: Task[]; agent: { agentId: string }; agents: Array<{ agentId: string; ownerId: string; role?: string }>; thread: { threadId: string }; holds: Array<{ taskId: string; act: string }>; principal: { id: string }; session: { token: string }; provider: { id: string }; project?: { id: string }; projectId?: string; id: string; routine: { routineId: string }; state: string; error?: { code?: string; details?: { reason?: string } }; code?: string; details?: { reason?: string } };

export async function req(d: Daemon, token: string | null, cap: string, input: unknown): Promise<{ status: number; data: Data }> {
  const r = await fetch(`${d.url}/v1/${cap.replaceAll(".", "/")}`, { method: "POST", headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(input) });
  const body = (await r.json()) as { data?: unknown; error?: unknown };
  return { status: r.status, data: (body.data ?? body) as Data };
}
let keys = 0;
export async function ok(d: Daemon, token: string, cap: string, input: Record<string, unknown> = {}): Promise<Data> {
  const r = await req(d, token, cap, { idempotencyKey: `po-${++keys}`, ...input });
  assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r.data)}`);
  return r.data;
}
export const pumped = <T>(d: Daemon, why: string, f: () => Promise<T | null>): Promise<T> => until(async () => { await d.hooks?.pump?.(); return f(); }, why);
export const me = async (d: Daemon, name: string, token: string): Promise<Who> => ({ name, token, id: (await ok(d, token, "identity.whoami")).principal.id });
const PASSWORD = "correct horse battery staple 9";
const DEVICE = { deviceName: "Mac", deviceClass: "desktop" };
const KEYS = { personKeyByPassword: "cGVyc29uLWJ5LXBhc3N3b3Jk", publicKey: "cHVibGljLWtleQ==", privateKeyWrapped: "cHJpdmF0ZS13cmFwcGVk", spaceKeys: [{ epoch: 1, wrapped: "c3BhY2Uta2V5LTE=" }] };
const caddy = { ok: true, status: 200, headers: { get: () => null }, text: async () => '{"apps":{"http":{}}}' };
/** A fresh team Space: claimed by dana (the owner), signed in, the Vault unlocked. */
async function fresh(extra: Record<string, unknown>, fn: (d: Daemon, owner: Who, dir: string, restart: () => Promise<Daemon>) => Promise<void>): Promise<void> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-only-"));
  const boot = (): Promise<Daemon> => startDaemon({
    config: loadConfig(["--data-dir", dir, "--port", "0", "--space", "spc_only", "--space-name", "Space", "--space-kind", "team", "--address", "team.example.com"], {}, "1.2.3"),
    codeRoot: CODE_ROOT,
    platform: fakePlatform({ os: "linux", hostname: "only", free: 80e9, commands: { [`findmnt -n -o SOURCE --target ${dir}`]: { stdout: "/dev/mapper/vyre\n" }, "lsblk -s -n -o TYPE /dev/mapper/vyre": { stdout: "crypt\ndisk\n" }, "docker info --format {{.ServerVersion}}": { stdout: "27.1.1\n" } } }),
    fetch: async () => caddy,
    intervals: { fast: 3_600_000, slow: 3_600_000, encryption: 3_600_000, commands: 3_600_000, hooks: 3_600_000 },
    ...extra,
  });
  let d = await boot();
  const unlocked = async (token: string): Promise<void> => {
    const r = await fetch(`${d.url}/local/vault/key/unlock`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify({ key: Buffer.alloc(32, 5).toString("base64") }) });
    assert.equal(r.status, 204);
  };
  try {
    const code = decodeURIComponent(new URL(d.claim!.url).pathname.split("/").pop() ?? "");
    assert.equal((await req(d, null, "identity.claim_owner", { code, spaceId: "spc_only", username: "dana", displayName: "Dana", password: PASSWORD, ...DEVICE, keys: KEYS })).status, 200);
    const token = (await req(d, null, "identity.sign_in", { username: "dana", password: PASSWORD, ...DEVICE })).data.session.token;
    await unlocked(token);
    // the same server again, on the same files: everything kept only in memory is gone
    await fn(d, await me(d, "owner dana", token), dir, async () => {
      await d.stop();
      d = await boot();
      await unlocked(token);
      return d;
    });
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
const assistantOf = (d: Daemon, who: Who): Promise<string> => ownAgent((cap, input) => ok(d, who.token, cap, input));

/** A fresh Space whose owner has a stand-in OpenAI account on their assistant: model turns are real, only the vendor is local. */
export async function modelled(fn: (d: Daemon, owner: Who, lead: string, v: Awaited<ReturnType<typeof vendor>>, dir: string, restart: () => Promise<Daemon>) => Promise<void>): Promise<void> {
  const v = await vendor();
  v.models.length = 0;
  v.models.push("gpt-6.1-sol");
  const realFetch = globalThis.fetch;
  const realCheck = process.env["VYRE_TEST_KEY_CHECK"];
  process.env["VYRE_TEST_KEY_CHECK"] = "vendor";
  globalThis.fetch = (u, i) => realFetch(String(u instanceof Request ? u.url : u).startsWith("https://api.openai.com") ? String(u).replace("https://api.openai.com", v.base) : u, i);
  const KEY = "sk-test-fixture-0123456789abcdef"; // secret-scan: fake
  try {
    await fresh({ now: () => Date.now(), vault: { secret: async () => KEY, signRs256: async () => "" } }, async (d, owner, dir, restart) => {
      const lead = await assistantOf(d, owner);
      const provider = (await ok(d, owner.token, "providers.add", { providerKey: "openai", connection: "api_key", apiKey: KEY, scope: "mine" })).provider.id;
      await ok(d, owner.token, "providers.set_space_use", { providerId: provider, allow: true });
      await fn(d, owner, lead, v, dir, restart);
    });
  } finally {
    globalThis.fetch = realFetch;
    if (realCheck === undefined) delete process.env["VYRE_TEST_KEY_CHECK"];
    else process.env["VYRE_TEST_KEY_CHECK"] = realCheck;
    v.close();
  }
}
