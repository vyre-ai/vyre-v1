// The main chat goes on from Home; words that ask for a clean start ("New topic") begin a talk of their own, on a booted server with the model vendor stand-in: what the model is really sent for it holds nothing of the older one,
// the next words in the chat go on in the new talk, and a stop and start of the server in between changes neither.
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
import { ownAgent } from "../../fixtures/own-agent.ts";

const caddyFetch: FetchFn = () =>
  Promise.resolve({
    ok: true,
    status: 200,
    headers: { get: () => null },
    text: () => Promise.resolve('{"apps":{"http":{}}}'),
  });
const KEY = "sk-test-fixture-0123456789abcdef"; // secret-scan: fake
const KEYS = {
  personKeyByPassword: "cGVyc29uLWJ5LXBhc3N3b3Jk",
  publicKey: "cHVibGljLWtleQ==",
  privateKeyWrapped: "cHJpdmF0ZS13cmFwcGVk",
  spaceKeys: [{ epoch: 1, wrapped: "c3BhY2Uta2V5LTE=" }],
};
const PASSWORD = "correct horse battery staple 9";

function boot(dir: string, kind: "personal" | "team"): Promise<Daemon> {
  return startDaemon({
    config: loadConfig(
      ["--data-dir", dir, "--port", "0", "--space", "spc_assist", "--space-name", "Space", "--space-kind", kind],
      {},
      "1.2.3",
    ),
    codeRoot: CODE_ROOT,
    platform: fakePlatform({
      os: "linux",
      hostname: "onb-assist",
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
  });
}

/** Only the fields this test reads. */
interface Data {
  session: { token: string };
  provider: { id: string };
  threadId: string;
  messages: Array<{ body?: string }>;
  turns: unknown[];
}
type Reply = { status: number; data: Data };
async function call(d: Daemon, token: string | null, cap: string, input: unknown): Promise<Reply> {
  const r = await fetch(`${d.url}/v1/${cap.replaceAll(".", "/")}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(input),
  });
  const body = (await r.json()) as { data?: unknown; error?: unknown };
  return { status: r.status, data: (body.data ?? body) as Data };
}
async function waitFor<T>(f: () => Promise<T | null>, ms = 40_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await f();
    if (v !== null) return v;
    if (Date.now() > end) throw new Error("waitFor: it never happened");
    await new Promise<void>((r) => setTimeout(r, 200));
  }
}

test("words from Home go on in the talk, and ones that ask for a clean start reach the model without the older talk", async () => {
  const v = await vendor();
  const realFetch = globalThis.fetch;
  globalThis.fetch = ((u: unknown, i?: RequestInit) => {
    const url = String((u as { url?: string })?.url ?? u);
    return realFetch(
      url.startsWith("https://api.openai.com") ? url.replace("https://api.openai.com", v.base) : (u as string),
      i,
    );
  }) as typeof fetch;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-assist-turn-"));
  let d = await boot(dir, "personal");
  let threadId = "";
  const stopAndStart = async (): Promise<void> => {
    await d.stop();
    d = await boot(dir, "personal");
  };
  try {
    const code = decodeURIComponent(new URL(d.claim!.url).pathname.split("/").pop() ?? "");
    const device = { deviceName: "Mac", deviceClass: "desktop" };
    assert.equal(
      (
        await call(d, null, "identity.claim_owner", {
          code,
          spaceId: "spc_assist",
          username: "dana",
          displayName: "Dana Reyes",
          password: PASSWORD,
          ...device,
          keys: KEYS,
        })
      ).status,
      200,
    );
    const token = (await call(d, null, "identity.sign_in", { username: "dana", password: PASSWORD, ...device })).data
      .session.token;
    const unlock = await fetch(`${d.url}/local/vault/key/unlock`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({
        key: Buffer.from(globalThis.crypto.getRandomValues(new Uint8Array(32))).toString("base64"),
      }),
    });
    assert.equal(unlock.status, 204);
    // the person makes their own agent before any AI account, as in the first start
    const assistant = { agentId: await ownAgent((cap, input) => call(d, token, cap, input).then((r) => r.data)) };
    // no notes are taken after an answer: that is a second reader, which asks the same stand-in
    const quiet = await call(d, token, "agents.update", {
      agentId: assistant.agentId,
      patch: { captureMode: "off" },
      idempotencyKey: "as-quiet",
    });
    assert.equal(quiet.status, 200, JSON.stringify(quiet.data));
    // then the person connects an AI key and lets the Space use it
    const provider = await call(d, token, "providers.add", {
      idempotencyKey: "as-provider",
      providerKey: "openai",
      connection: "api_key",
      apiKey: KEY,
      scope: "mine",
    });
    assert.equal(provider.status, 200, JSON.stringify(provider.data));
    assert.equal(
      (
        await call(d, token, "providers.set_space_use", {
          idempotencyKey: "as-use",
          providerId: provider.data.provider.id,
          allow: true,
        })
      ).status,
      200,
    );
    const say = async (from: "home" | "chat", words: string, reply: string): Promise<string> => {
      v.script.push({ text: reply });
      const before = v.requests.length;
      const key = `k-${words}`;
      const sent =
        from === "home"
          ? await call(d, token, "chat.to_assistant", { body: words, idempotencyKey: key })
          : await call(d, token, "chat.post", { threadId, body: words, idempotencyKey: key });
      assert.equal(sent.status, 200, JSON.stringify(sent.data));
      threadId ||= sent.data.threadId;
      await waitFor(async () => {
        await d.hooks?.pump?.();
        const r = await call(d, token, "chat.messages.list", { threadId });
        const seen = r.data.messages;
        const { turns } = (await call(d, token, "engine.turns.list", { threadId, state: ["queued", "running"], limit: 1 })).data;
        return seen.some((m) => (m.body ?? "").includes(reply)) && turns.length === 0 ? true : null;
      }, 20_000);
      // what the model was told, without the list of tools
      return v.requests.slice(before).map((q) => JSON.stringify((JSON.parse(q) as { messages: unknown }).messages)).join("\n");
    };
    /** Every place the older talk shows, with the words around it. */
    const older = (text: string): string[] => text.match(/.{0,120}(Pat Quill|zebra|the rent).{0,60}/gi) ?? [];
    await say("home", "The lease of Pat Quill ends in May", "Noted, the zebra lease.");
    const goesOn = await say("chat", "And the rent?", "The rent is due.");
    assert.match(goesOn, /Pat Quill/, "words in the chat go on in the talk");
    // this is the main chat with the agent: it is named for the agent, so no name can carry the older talk into the new one
    const named = await call(d, token, "threads.update", { threadId, title: "Moving the zebra lease", idempotencyKey: "as-name" });
    assert.equal(named.status, 422, JSON.stringify(named.data));
    assert.match(JSON.stringify(named.data), /keeps the agent's name/);
    assert.match(await say("chat", "And who signs?", "You sign."), /Pat Quill/, "the talk goes on after the refused name");
    const stays = await say("home", "And the deposit?", "The deposit is paid.");
    assert.match(stays, /Pat Quill/, "words from Home go on in the talk too");
    const fresh = await say("home", "New topic: write a birthday card", "A card with balloons.");
    assert.match(fresh, /birthday card/);
    assert.deepEqual(older(fresh), [], "nothing of the older talk is sent");
    await stopAndStart();
    const inNew = await say("chat", "Make it blue", "Blue it is.");
    assert.match(inNew, /birthday card/, "the new talk goes on after a restart");
    assert.match(inNew, /balloons/);
    assert.deepEqual(older(inNew), []);
  } finally {
    globalThis.fetch = realFetch;
    v.close();
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
