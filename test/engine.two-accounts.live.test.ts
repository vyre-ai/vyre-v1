// A person picked a model and has two accounts, and only the first serves it. When the first one is refused or runs out, the turn says so. It never says "choose a model".
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { boot, call, connect, makeAgent, seededDir, waitFor } from "./support/live.ts";
import { fakeSpaceKey, setSpaceKey } from "./support/space-key-endpoint.ts";
import { scriptedProvider } from "../agent/src/turn-engine/scripted-session.ts";

type Json = any;

for (const code of ["provider.auth_failed", "provider.rate_limited"])
test(`two accounts, one serves the picked model: ${code} stays the error`, { timeout: 200_000 }, async () => {
  const bad = scriptedProvider({ script: [{ type: "error", code, message: "no" } as never] });
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const url = String(input);
    const id = url.startsWith("https://api.anthropic.com/") ? "claude-sonnet-5-5" : url.startsWith("https://api.openai.com/") ? "gpt-5.5" : null;
    return id === null ? realFetch(input, init) : new Response(JSON.stringify({ data: [{ id }] }), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  const space = await fakeSpaceKey(["glm-5.3"]);
  const dir = seededDir();
  const d = await boot(dir, (o) => bad.openSession(o));
  let n = 0;
  const ok = async (c: string, i: Json = {}): Promise<Json> => {
    const r = await call(d, c, { ...i, idempotencyKey: `two-${n++}` });
    assert.equal(r.status, 200, `${c}: ${JSON.stringify(r.data)}`);
    return r.data;
  };
  try {
    await connect(d);
    for (const p of (await ok("providers.list")).providers) await ok("providers.remove", { providerId: p.id });
    const folderId = (await ok("vault.folders.create", { name: "Keys", scope: "mine" })).folder.id;
    await ok("providers.add", { providerKey: "anthropic", connection: "api_key", apiKey: "sk-ant-api03-test-First-0123456789", name: "First", scope: "mine", folderId }); // secret-scan: fake
    // the second account is the Space AI key, which serves other models only
    await setSpaceKey(d, d.token, space);
    const agentId = await makeAgent(d, "Mila");
    const threadId = (await ok("chat.start", { kind: "chat", agentIds: [agentId] })).thread.threadId;
    await ok("engine.set_model", { threadId, agentId, model: "claude-sonnet-5-5" });
    const say = async (body: string): Promise<Json> => {
      const before = (await ok("engine.turns.list", { threadId })).turns.length;
      await ok("chat.post", { threadId, body, mentions: [{ kind: "agent", id: agentId }] });
      return waitFor(async () => {
        await d.hooks?.pump?.();
        const t = (await ok("engine.turns.list", { threadId })).turns.filter((x: Json) => x.state !== "running" && x.state !== "queued");
        return t.length > before ? t.at(-1) : null;
      });
    };
    for (const body of ["Hello", "And now?"]) {
      const turn = await say(body);
      assert.equal(turn.error?.code, code, JSON.stringify(turn));
    }
  } finally {
    globalThis.fetch = realFetch;
    await d.stop();
    await space.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
