// The AI account a person picks in a chat is the one that pays: two accounts of one company on a booted daemon, and the key that reached the company is read at the company's end.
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
import { DAY_MS, LICENSE_DAYS, encodeLicense, signLicense } from "../../kernel/src/license/file.ts";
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

/** A new team Space with its owner signed in, an AI account, and a chat with one agent. `send` is the way to Vyre; `sent` gets the key of every request that reached the AI company. */
async function world(send: Send, sent: Array<{ key: string; body: string }>) {
  const v = await vendor();
  const realFetch = globalThis.fetch;
  // only a request that carries what was said in the chat counts: Vyre makes small requests of its own beside the answer
  globalThis.fetch = ((u: unknown, i?: RequestInit) => {
    const url = String((u as { url?: string })?.url ?? u);
    const h = new Headers(i?.headers ?? (u as Request).headers ?? {});
    if (url.startsWith("https://api.openai.com") && !url.endsWith("/models")) sent.push({ key: (h.get("authorization") ?? "").includes("SECOND") ? "#OpenAI_2" : "#OpenAI", body: String(i?.body ?? "") });
    return realFetch(url.startsWith("https://api.openai.com") ? url.replace("https://api.openai.com", v.base) : (u as string), i);
  }) as typeof fetch;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-picked-account-"));
  let clock = Date.now();
  const d = await startDaemon({
    config: loadConfig(["--data-dir", dir, "--port", "0", "--space", "spc_lic", "--space-name", "Space", "--space-kind", "team"], {}, "1.2.3"),
    codeRoot: CODE_ROOT,
    now: () => clock,
    platform: fakePlatform({
      os: "linux",
      hostname: "picked-account",
      free: 80e9,
      commands: {
        [`findmnt -n -o SOURCE --target ${dir}`]: { stdout: "/dev/mapper/vyre\n" },
        "lsblk -s -n -o TYPE /dev/mapper/vyre": { stdout: "crypt\ndisk\n" },
        "docker info --format {{.ServerVersion}}": { stdout: "27.1.1\n" },
      },
    }),
    fetch: caddyFetch,
    intervals: { fast: 3_600_000, slow: 3_600_000, encryption: 3_600_000, commands: 3_600_000, hooks: 3_600_000 },
    vault: { secret: async (...q: unknown[]) => { return JSON.stringify(q).includes("OpenAI_2") ? KEY + "SECOND" : KEY; }, signRs256: async () => "" },
    license: { build: { kind: "development", vyreKey: vyre.pub }, send, env: {} },
  });
  const code = decodeURIComponent(new URL(d.claim!.url).pathname.split("/").pop() ?? "");
  const device = { deviceName: "Mac", deviceClass: "desktop" };
  assert.equal(
    (await call(d, null, "identity.claim_owner", { code, spaceId: "spc_lic", username: "dana", displayName: "Dana Reyes", password: PASSWORD, ...device, keys: KEYS })).status,
    200,
  );
  const token = pick<string>((await call(d, null, "identity.sign_in", { username: "dana", password: PASSWORD, ...device })).data, "session", "token");
  const unlock = await fetch(`${d.url}/local/vault/key/unlock`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify({ key: Buffer.from(globalThis.crypto.getRandomValues(new Uint8Array(32))).toString("base64") }),
  });
  assert.equal(unlock.status, 204);
  const made = await call(d, token, "agents.create", { name: "Scout", computer: false, idempotencyKey: "lic-agent" });
  assert.equal(made.status, 200, JSON.stringify(made.data));
  const assistant = pick<{ agentId: string }>(made.data, "agent");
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
  const stop = async (): Promise<void> => {
    globalThis.fetch = realFetch;
    v.close();
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  };
  return { assistant, threadId, provider, v, d, token, say, messages, stop, now: () => clock };
}

type Msg = { author?: { kind?: string }; body?: string };

test("the account picked in the chat pays, each time it is changed", async () => {
  let at = (): number => Date.now();
  const sent: Array<{ key: string; body: string }> = [];
  const w = await world(async (_path, req) => {
    const body = { id: "lic_two", space: "spc_a", customer: "Acme", seats: 5, features: [], issuedAt: at(), expiresAt: at() + LICENSE_DAYS * DAY_MS, spaceKey: req.spaceKey, nonce: req.nonce };
    return { kind: "license", file: encodeLicense(signLicense(body, vyre.seed)) };
  }, sent);
  at = w.now;
  const { v, d, token, assistant, threadId } = w;
  try {
    assert.equal((await call(d, token, "license.activate", { code: "VYRE-TEST-CODE-0000-0001" })).status, 200);
    assert.equal((await call(d, token, "providers.add", { idempotencyKey: "two", providerKey: "openai", connection: "api_key", apiKey: KEY + "SECOND", scope: "mine" })).status, 200);
    const models = pick<Array<{ model: string }>>((await call(d, token, "engine.models.list", { threadId, accountRef: "#OpenAI_2", refresh: true })).data, "models");
    let n = 0;
    const answers = async (): Promise<number> => (await w.messages()).filter((m) => m.author?.kind === "agent").length;
    /** What the chat's account button asks, then one message: the key that reached the company. */
    const namedAndPaid = async (): Promise<{ named: string; paid: string[] }> => {
      const asked = await call(d, token, "engine.account.resolve", { threadId, agentId: assistant.agentId, dry: true });
      assert.equal(asked.status, 200, JSON.stringify(asked.data));
      const said = `hello round ${++n}`;
      const before = await answers();
      await w.say(said);
      // the answer is in the chat, so every request for this round has been made
      await waitFor(async () => { await d.hooks?.pump?.(); return (await answers()) > before && sent.some((r) => r.body.includes(said)) ? true : null; }, 20_000);
      return { named: pick<string>(asked.data, "accountRef"), paid: [...new Set(sent.filter((r) => r.body.includes(said)).map((r) => r.key))] };
    };
    const unpicked = await namedAndPaid();
    assert.deepEqual(unpicked.paid, [unpicked.named], "before anybody picks");
    for (const ref of ["#OpenAI_2", "#OpenAI", "#OpenAI_2"]) {
      // only what the chat's model list sends
      const set = await call(d, token, "engine.set_model", { threadId, agentId: assistant.agentId, model: models[0]!.model, provider: "openai", accountRef: ref });
      assert.equal(set.status, 200, JSON.stringify(set.data));
      const row = pick<Array<{ accountRef?: string }>>((await call(d, token, "threads.get", { threadId })).data, "thread", "agents")[0]!;
      assert.equal(row.accountRef, ref, "the chat keeps the pick");
      assert.deepEqual(await namedAndPaid(), { named: ref, paid: [ref] }, "after picking " + ref);
    }
    const cleared = await call(d, token, "threads.agent.configure", { threadId, agentId: assistant.agentId, accountRef: null });
    assert.equal(cleared.status, 200, JSON.stringify(cleared.data));
    const old = await namedAndPaid();
    assert.deepEqual(old.paid, [old.named], "with an old pick that the payment does not follow");
  } finally {
    await w.stop();
  }
});
