// The license at the engine's turn start, through a booted daemon: a person's chat turn on a Space with no license, on a lapsed one, and on one
// that was renewed. Removing the licensed flag from the real engine seam (host/src/seams/engine.ts) makes the first two turns run, so this test fails.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fakePlatform } from "../src/platform/index.ts";
import type { FetchFn } from "../src/platform/probes.ts";
import { loadConfig } from "../src/daemon/config.ts";
import { CODE_ROOT, startDaemon } from "../src/daemon/daemon.ts";
import type { Daemon } from "../src/daemon/daemon.ts";
import { vendor } from "../../fixtures/model-vendor.ts";
import { ed25519Pair } from "../../kernel/src/seal/index.ts";
import { DAY_MS, GRACE_DAYS, LICENSE_DAYS, encodeLicense, signLicense } from "../../kernel/src/license/file.ts";

const caddyFetch: FetchFn = () =>
  Promise.resolve({ ok: true, status: 200, headers: { get: () => null }, text: () => Promise.resolve('{"apps":{"http":{}}}') });
const KEY = "sk-test-fixture-0123456789abcdef"; // secret-scan: fake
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

test("a chat turn does not run on a Space with no license or a lapsed one, and runs after the license is renewed", async () => {
  const v = await vendor();
  const realFetch = globalThis.fetch;
  globalThis.fetch = ((u: unknown, i?: RequestInit) => {
    const url = String((u as { url?: string })?.url ?? u);
    return realFetch(url.startsWith("https://api.openai.com") ? url.replace("https://api.openai.com", v.base) : (u as string), i);
  }) as typeof fetch;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-license-turn-"));
  let clock = Date.now();
  const boot = (system: "linux" | "darwin") => startDaemon({
    config: loadConfig(["--data-dir", dir, "--port", "0", "--space", "spc_lic", "--space-name", "Space", "--space-kind", "team"], {}, "1.2.3"),
    codeRoot: CODE_ROOT,
    now: () => clock,
    platform: fakePlatform({
      os: system,
      hostname: "lic-turn",
      free: 80e9,
      commands: {
        [`findmnt -n -o SOURCE --target ${dir}`]: { stdout: "/dev/mapper/vyre\n" },
        "lsblk -s -n -o TYPE /dev/mapper/vyre": { stdout: "crypt\ndisk\n" },
        "docker info --format {{.ServerVersion}}": { stdout: "27.1.1\n" },
      },
    }),
    fetch: caddyFetch,
    intervals: { fast: 3_600_000, slow: 3_600_000, encryption: 3_600_000, commands: 3_600_000, hooks: 3_600_000 },
    vault: { secret: async () => KEY, signRs256: async () => "" },
    license: { build: { kind: "development", vyreKey: vyre.pub }, send: async () => Promise.reject(new Error("offline")), env: {} },
  });
  let d = await boot("linux");
  try {
    const code = decodeURIComponent(new URL(d.claim!.url).pathname.split("/").pop() ?? "");
    const device = { deviceName: "Mac", deviceClass: "desktop" };
    assert.equal(
      (await call(d, null, "identity.claim_owner", { code, spaceId: "spc_lic", username: "dana", displayName: "Dana Reyes", password: PASSWORD, ...device, keys: KEYS })).status,
      200,
    );
    const signIn = async () => pick<string>((await call(d, null, "identity.sign_in", { username: "dana", password: PASSWORD, ...device })).data, "session", "token");
    let token = await signIn();
    const me = pick<string>((await call(d, token, "identity.whoami", {})).data, "principal", "id");
    const vaultKey = Buffer.from(globalThis.crypto.getRandomValues(new Uint8Array(32))).toString("base64");
    const unlock = async () =>
      (await fetch(`${d.url}/local/vault/key/unlock`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
        body: JSON.stringify({ key: vaultKey }),
      })).status;
    assert.equal(await unlock(), 204);
    const assistant = await waitFor(async () => {
      await d.hooks?.pump?.();
      const l = pick<Array<{ agentId: string; ownerId: string; role?: string }>>((await call(d, token, "agents.list", { section: "personal", limit: 100 })).data, "agents");
      return l.find((a) => a.ownerId === me && a.role === "assistant") ?? null;
    });
    // first run needs no license: connecting an AI account is open
    const provider = await call(d, token, "providers.add", { idempotencyKey: "lic-provider", providerKey: "openai", connection: "api_key", apiKey: KEY, scope: "mine" });
    assert.equal(provider.status, 200, JSON.stringify(provider.data));
    assert.equal((await call(d, token, "providers.set_space_use", { idempotencyKey: "lic-use", providerId: pick<string>(provider.data, "provider", "id"), allow: true })).status, 200);
    const started = await call(d, token, "chat.start", { kind: "chat", agentIds: [assistant.agentId], title: "Hello", idempotencyKey: "lic-chat" });
    assert.equal(started.status, 200, JSON.stringify(started.data));
    const threadId = pick<string>(started.data, "thread", "threadId");
    let n = 0;
    const say = async (body: string) =>
      call(d, token, "chat.post", { threadId, body, mentions: [{ kind: "agent", id: assistant.agentId }], idempotencyKey: `lic-post-${++n}` });
    const turns = async (state: string) =>
      pick<Array<{ id: string; state: string; error?: { code?: string } | null }>>((await call(d, token, "engine.turns.list", { threadId, state: [state] })).data, "turns") ?? [];
    const failedWith = async (count: number) =>
      waitFor(async () => {
        await d.hooks?.pump?.();
        const t = await turns("failed");
        return t.length >= count ? t : null;
      });

    // 1. no license
    assert.equal((await say("one")).status, 200, "a person's chat message is allowed; the turn is what stops");
    const first = await failedWith(1);
    assert.equal(first[0]?.error?.code, "engine.no_license");
    // 2. a license, then it lapses
    const st = { spaceKey: pick<string>((await call(d, token, "license.status", {})).data, "spaceKey") };
    const file = (issuedAt: number, id: string) =>
      encodeLicense(signLicense({ id, space: "spc_a", customer: "Acme", seats: 5, features: [], issuedAt, expiresAt: issuedAt + LICENSE_DAYS * DAY_MS, spaceKey: st.spaceKey }, vyre.seed));
    assert.equal((await call(d, token, "license.install", { file: file(clock, "lic_1") })).status, 200);
    clock += (LICENSE_DAYS + GRACE_DAYS) * DAY_MS + 60_000;
    assert.equal((await say("two")).status, 200);
    const second = await failedWith(2);
    assert.ok(second.some((t) => t.error?.code === "engine.license"), "the lapsed one has its own code");
    assert.equal(v.requests.length, 0, "no turn reached the model while there was no active license");
    // 3. renewed: the message that waited is answered by itself, then the next one
    v.script.push({ text: "Hi, about two." }, { text: "Hi Dana." });
    assert.equal((await call(d, token, "license.install", { file: file(clock, "lic_2") })).status, 200);
    const answered = (text: string) =>
      waitFor(async () => {
        await d.hooks?.pump?.();
        const r = await call(d, token, "chat.messages.list", { threadId });
        return (pick<Array<{ author?: { kind?: string }; body?: string }> | undefined>(r.data, "messages"))?.find((x) => x.author?.kind === "agent" && (x.body ?? "").includes(text)) ?? null;
      }, 20_000);
    assert.ok(await answered("Hi, about two."), "the waiting message is answered with nothing more typed");
    assert.equal((await say("three")).status, 200);
    const reply = await answered("Hi Dana.");
    assert.ok(reply, "after renewal the turn runs and the assistant answers");
    assert.equal(v.requests.length, 2, "the waiting message and the new one, once each");
    // 4. it lapses again, and the same Space is then one person alone on their own computer: what waited is answered with no license, and so is the next one
    clock += (LICENSE_DAYS + GRACE_DAYS) * DAY_MS + 60_000;
    assert.equal((await say("four")).status, 200);
    await failedWith(second.length + 1);
    assert.equal(v.requests.length, 2);
    v.script.push({ text: "Hi, about four." }, { text: "Still here." });
    await d.stop();
    d = await boot("darwin");
    token = await signIn();
    assert.equal(await unlock(), 204);
    assert.equal(pick<string>((await call(d, token, "license.status", {})).data, "state"), "free");
    assert.ok(await answered("Hi, about four."), "the waiting message is answered by itself");
    assert.equal((await say("five")).status, 200);
    assert.ok(await answered("Still here."));
  } finally {
    globalThis.fetch = realFetch;
    v.close();
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
