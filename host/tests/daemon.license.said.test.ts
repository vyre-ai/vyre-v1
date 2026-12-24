// What a person sees on a Space with no license, through a booted daemon: Vyre says why nobody answers, and the message is answered once a license is in.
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
import type { Send } from "../src/license-activate.ts";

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

/** A new team Space with its owner signed in, an AI account, and a chat with their Assistant. `send` is the way to Vyre; `tick` moves the Space\x27s clock and runs what is due. */
async function world(send: Send) {
  const v = await vendor();
  const realFetch = globalThis.fetch;
  globalThis.fetch = ((u: unknown, i?: RequestInit) => {
    const url = String((u as { url?: string })?.url ?? u);
    return realFetch(url.startsWith("https://api.openai.com") ? url.replace("https://api.openai.com", v.base) : (u as string), i);
  }) as typeof fetch;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-license-turn-"));
  let clock = Date.now();
  const d = await startDaemon({
    config: loadConfig(["--data-dir", dir, "--port", "0", "--space", "spc_lic", "--space-name", "Space", "--space-kind", "team"], {}, "1.2.3"),
    codeRoot: CODE_ROOT,
    now: () => clock,
    platform: fakePlatform({
      os: "linux",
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
    license: { build: { kind: "development", vyreKey: vyre.pub }, send, env: {} },
  });
  const code = decodeURIComponent(new URL(d.claim!.url).pathname.split("/").pop() ?? "");
  const device = { deviceName: "Mac", deviceClass: "desktop" };
  assert.equal(
    (await call(d, null, "identity.claim_owner", { code, spaceId: "spc_lic", username: "dana", displayName: "Dana Reyes", password: PASSWORD, ...device, keys: KEYS })).status,
    200,
  );
  const token = pick<string>((await call(d, null, "identity.sign_in", { username: "dana", password: PASSWORD, ...device })).data, "session", "token");
  const me = pick<string>((await call(d, token, "identity.whoami", {})).data, "principal", "id");
  const unlock = await fetch(`${d.url}/local/vault/key/unlock`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify({ key: Buffer.from(globalThis.crypto.getRandomValues(new Uint8Array(32))).toString("base64") }),
  });
  assert.equal(unlock.status, 204);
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
  const messages = async (): Promise<Msg[]> => pick<Msg[]>((await call(d, token, "chat.messages.list", { threadId })).data, "messages");
  const fromVyre = async (): Promise<Msg[]> => (await messages()).filter((m) => m.kind === "system" && (m.body ?? "").includes("Vyre license"));

  const stop = async (): Promise<void> => {
    globalThis.fetch = realFetch;
    v.close();
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  };
  return { v, d, token, say, messages, fromVyre, stop, now: () => clock, advance: (ms: number) => void (clock += ms) };
}

type Msg = { kind?: string; author?: { kind?: string; id?: string }; body?: string; blocks?: Array<{ type?: string; data?: { code?: string } }> };

test("a Space with no license says so in the chat in Vyre\x27s own name, and answers the waiting message once after the code", async () => {
  const w = await world(async () => Promise.reject(new Error("offline")));
  const { v, d, token, say, messages, fromVyre } = w;
  try {
    assert.equal((await say("one")).status, 200);
    const told = await waitFor(async () => {
      await d.hooks?.pump?.();
      const l = await fromVyre();
      return l.length > 0 ? l : null;
    }, 15_000);
    assert.equal(told.length, 1);
    assert.equal(told[0]?.author?.kind, "service", "Vyre says it, not the agent");
    const turn = told[0]?.blocks?.find((b) => b.type === "turn_status")?.data as { code?: string; fix?: string } | undefined;
    assert.equal(turn?.code, "engine.no_license", "a screen can offer the way in");
    assert.match(turn?.fix ?? "", /^usr_/, "to the owner who asked");
    assert.equal(v.requests.length, 0);

    // the code is entered: the waiting message is answered, with nothing more typed, and once
    const spaceKey = pick<string>((await call(d, token, "license.status", {})).data, "spaceKey");
    const file = encodeLicense(signLicense({ id: "lic_1", space: "spc_a", customer: "Acme", seats: 5, features: [], issuedAt: w.now(), expiresAt: w.now() + LICENSE_DAYS * DAY_MS, spaceKey }, vyre.seed));
    v.script.push({ text: "Hi Dana." }, { text: "Hi again." });
    assert.equal((await call(d, token, "license.install", { file })).status, 200);
    const answers = async (): Promise<Msg[]> => (await messages()).filter((m) => m.author?.kind === "agent" && (m.body ?? "").startsWith("Hi"));
    await waitFor(async () => {
      await d.hooks?.pump?.();
      return (await answers()).length > 0 ? true : null;
    }, 20_000);
    assert.equal((await call(d, token, "license.install", { file })).status, 200);
    for (let i = 0; i < 15; i++) {
      await d.hooks?.pump?.();
      await new Promise<void>((r) => setTimeout(r, 200));
    }
    assert.equal((await answers()).length, 1, "answered once, not twice");
    assert.equal(v.requests.length, 1);
  } finally {
    await w.stop();
  }
});

test("a license that comes back by itself after a long time offline answers the waiting message, once", async () => {
  let up = true;
  let at = (): number => Date.now();
  const w = await world(async (_path, req) => {
    if (!up) throw new Error("offline");
    const body = { id: "lic_back", space: "spc_a", customer: "Acme", seats: 5, features: [], issuedAt: at(), expiresAt: at() + LICENSE_DAYS * DAY_MS, spaceKey: req.spaceKey, nonce: req.nonce };
    return { kind: "license", file: encodeLicense(signLicense(body, vyre.seed)) };
  });
  at = w.now;
  const { v, d, token, say, messages, fromVyre } = w;
  const pump = async (): Promise<void> => void (await d.hooks?.pump?.());
  try {
    assert.equal((await call(d, token, "license.activate", { code: "VYRE-TEST-CODE-0000-0001" })).status, 200);
    up = false;
    w.advance((LICENSE_DAYS + GRACE_DAYS + 40) * DAY_MS);
    await d.scheduler.tick();
    assert.equal((await say("one")).status, 200);
    await waitFor(async () => {
      await pump();
      return (await fromVyre()).length > 0 ? true : null;
    }, 15_000);
    // nobody types anything: the connection is back, and the hourly renewal does the rest
    up = true;
    v.script.push({ text: "Hi Dana." }, { text: "Hi again." });
    w.advance(3_600_000 + 1000);
    await d.scheduler.tick();
    const answers = async (): Promise<unknown[]> => (await messages()).filter((m) => m.author?.kind === "agent" && (m.body ?? "").startsWith("Hi"));
    await waitFor(async () => {
      await pump();
      return (await answers()).length > 0 ? true : null;
    }, 20_000);
    w.advance(3_600_000 + 1000);
    await d.scheduler.tick();
    for (let i = 0; i < 10; i++) {
      await pump();
      await new Promise<void>((r) => setTimeout(r, 200));
    }
    assert.equal((await answers()).length, 1, "answered once, not twice");
  } finally {
    await w.stop();
  }
});
