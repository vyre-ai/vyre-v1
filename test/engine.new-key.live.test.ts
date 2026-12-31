// A person whose AI key is refused adds a good one. The same chat answers with it at once, on Try again and on the next message, with no question about paying.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { boot, call, connect, makeAgent, seededDir, waitFor } from "./support/live.ts";
import { scriptedProvider } from "../agent/src/turn-engine/scripted-session.ts";

type Json = any;

for (const scope of ["mine", "shared"] as const)
test(scope === "mine" ? "a good key added after a refused one is used at once, in the same chat" : "a company key after a refused own key is asked about, in words about the refusal", { timeout: 200_000 }, async () => {
  const good = scriptedProvider({ script: [{ type: "text", text: "Done." }, { type: "done" }] });
  const bad = scriptedProvider({ script: [{ type: "error", code: "provider.auth_failed", message: "no" } as never] });
  let refused = "";
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) =>
    String(input).startsWith("https://api.anthropic.com/")
      ? new Response(JSON.stringify({ data: [{ id: "claude-sonnet-5-5" }] }), { status: 200, headers: { "content-type": "application/json" } })
      : realFetch(input, init)) as typeof fetch;
  const dir = seededDir();
  const d = await boot(dir, (o) => ((o as Json).account?.ref === refused ? bad : good).openSession(o));
  let n = 0;
  const ok = async (c: string, i: Json = {}): Promise<Json> => {
    const r = await call(d, c, { ...i, idempotencyKey: `newkey-${n++}` });
    assert.equal(r.status, 200, `${c}: ${JSON.stringify(r.data)}`);
    return r.data;
  };
  try {
    await connect(d);
    for (const p of (await ok("providers.list")).providers) await ok("providers.remove", { providerId: p.id });
    const folderId = (await ok("vault.folders.create", { name: "Keys", scope: "mine" })).folder.id;
    const addKey = async (name: string, where: "mine" | "shared" = "mine"): Promise<string> => {
      const folder = where === "mine" ? folderId : (await ok("vault.folders.create", { name: "Company keys", scope: "shared" })).folder.id;
      return (await ok("providers.add", { providerKey: "anthropic", connection: "api_key", apiKey: `sk-ant-api03-test-${name}-0123456789`, name, scope: where, folderId: folder })).provider.handle; // secret-scan: fake
    };
    refused = await addKey("First");
    const agentId = await makeAgent(d, "Mila");
    const threadId = (await ok("chat.start", { kind: "chat", agentIds: [agentId] })).thread.threadId;
    const turns = async (): Promise<Json[]> => (await ok("engine.turns.list", { threadId })).turns;
    const ended = async (): Promise<Json[]> => (await turns()).filter((t) => t.state !== "running" && t.state !== "queued");
    const after = async (act: () => Promise<unknown>): Promise<Json> => {
      const seen = new Set((await ended()).map((t) => t.turnId));
      await act();
      return waitFor(async () => {
        await d.hooks?.pump?.();
        return (await ended()).find((t) => !seen.has(t.turnId)) ?? null;
      });
    };
    const say = (body: string): Promise<unknown> => ok("chat.post", { threadId, body, mentions: [{ kind: "agent", id: agentId }] });
    const first = await after(() => say("Hello"));
    assert.match(String(first.error?.code ?? first.error), /auth_failed/);

    await addKey("Second", scope);
    const again = await after(() => ok("engine.turn.retry", { turnId: first.turnId }));
    if (scope === "shared") {
      assert.equal(again.error?.code, "paid_fallback", JSON.stringify(again));
      const line = async (): Promise<Json | null> => {
        await d.hooks?.pump?.();
        const blocks = (await ok("chat.messages.list", { threadId })).messages.flatMap((m: Json) => m.blocks ?? []);
        return blocks.find((b: Json) => b.type === "turn_status" && b.data?.turnId === again.turnId) ?? null;
      };
      assert.equal((await waitFor(line)).data.refused, true, "the chat line knows a key was refused, not that a plan ran out");
      await ok("engine.turn.retry", { turnId: again.turnId }); // Try now must not answer that something entered is wrong
      return;
    }
    assert.equal(again.state, "completed", `try again: ${JSON.stringify(again)}`);
    const next = await after(() => say("And now?"));
    assert.equal(next.state, "completed", `the next message: ${JSON.stringify(next)}`);
    const asks = (await ok("tasks.needs_you")).items.map((x: Json) => x.task ?? x).filter((t: Json) => /key\?$/.test(t.title));
    assert.deepEqual(asks, [], "nobody is asked to say yes to their own new key");
  } finally {
    globalThis.fetch = realFetch;
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

for (const which of ["the company key is refused", "the own key is refused and the agent is on a company key"] as const)
test(`${which}: nobody is charged without being asked`, { timeout: 200_000 }, async () => {
  const good = scriptedProvider({ script: [{ type: "text", text: "Done." }, { type: "done" }] });
  const bad = scriptedProvider({ script: [{ type: "error", code: "provider.auth_failed", message: "no" } as never] });
  let refused = "";
  const used: string[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) =>
    String(input).startsWith("https://api.anthropic.com/")
      ? new Response(JSON.stringify({ data: [{ id: "claude-sonnet-5-5" }] }), { status: 200, headers: { "content-type": "application/json" } })
      : realFetch(input, init)) as typeof fetch;
  const dir = seededDir();
  const d = await boot(dir, (o) => { used.push(String((o as Json).account?.ref)); return ((o as Json).account?.ref === refused ? bad : good).openSession(o); });
  let n = 0;
  const ok = async (c: string, i: Json = {}): Promise<Json> => {
    const r = await call(d, c, { ...i, idempotencyKey: `whose-${n++}` });
    assert.equal(r.status, 200, `${c}: ${JSON.stringify(r.data)}`);
    return r.data;
  };
  try {
    await connect(d);
    for (const p of (await ok("providers.list")).providers) await ok("providers.remove", { providerId: p.id });
    const addKey = async (name: string, scope: "mine" | "shared"): Promise<string> => {
      const folderId = (await ok("vault.folders.create", { name: `${name} keys`, scope })).folder.id;
      return (await ok("providers.add", { providerKey: "anthropic", connection: "api_key", apiKey: `sk-ant-api03-test-${name}-0123456789`, name, scope, folderId })).provider.handle; // secret-scan: fake
    };
    const mine = await addKey("Mine", "mine");
    const company = await addKey("Company", "shared");
    const companyRefused = which === "the company key is refused";
    refused = companyRefused ? company : mine;
    const agentId = await makeAgent(d, "Mila");
    const threadId = (await ok("chat.start", { kind: "chat", agentIds: [agentId] })).thread.threadId;
    if (!companyRefused) await ok("agents.update", { agentId, patch: { accountKey: company, accountPolicy: "key" } });
    await ok("engine.set_model", { threadId, agentId, model: "claude-sonnet-5-5", accountRef: refused });
    await ok("chat.post", { threadId, body: "Hello", mentions: [{ kind: "agent", id: agentId }] });
    const turn = await waitFor(async () => {
      await d.hooks?.pump?.();
      return ((await ok("engine.turns.list", { threadId })).turns as Json[]).find((t) => t.state !== "running" && t.state !== "queued") ?? null;
    });
    assert.equal(turn.error?.code, "paid_fallback", JSON.stringify(turn));
    assert.deepEqual(used.filter((r) => r !== refused), [], "the other key never ran");
  } finally {
    globalThis.fetch = realFetch;
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
