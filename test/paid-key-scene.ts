import assert from "node:assert/strict";
import fs from "node:fs";
import { boot, seededDir } from "./memory-live-kit.ts";
import { providerFetch } from "./vault-turn-asker-kit.ts";
import type { DriverEvent, EngineSession, OpenSession } from "../agent/src/turn-engine/types.ts";
import { api, connectClaude, door, join, ok, standIn } from "./member-key-kit.ts";

// A person's own paid key that somebody else chose pays nothing until its owner says yes, and only the owner can say it.
type Daemon = Awaited<ReturnType<typeof boot>>;
type Member = Awaited<ReturnType<typeof join>>;
type Ask = { id: string; title: string };
type Scene = {
  d: Daemon; tried: string[]; agentId: string; rhoda: Member; sara: Member; plan: string; paid: string;
  post(threadId: string, body: string, token?: string): Promise<unknown>;
  settle(n?: number): Promise<void>;
  needs(token?: string): Promise<Ask[]>;
};
export async function scene(planOut: boolean, fn: (s: Scene) => Promise<void>, noPlan = false) {
  const dir = seededDir();
  const tried: string[] = [];
  const open: OpenSession = async (spec) => {
    const a = spec.account;
    if (a) tried.push(`${a.ref} payer=${a.payer}`);
    const s = await standIn(spec);
    if (!planOut || a?.kind !== "subscription") return s;
    return { ...s, async *send(): AsyncGenerator<DriverEvent> { yield { type: "error", code: "provider.rate_limited", message: "out of quota" }; } } as EngineSession;
  };
  const d = await boot(dir, open, undefined, { vault: undefined, providerFetch } as never);
  try {
    await fetch(`${d.url}/local/vault/key/unlock`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${d.token}` }, body: JSON.stringify({ key: Buffer.alloc(32, 3).toString("base64") }) });
    const agentId = (await ok(d, d.token, "agents.create", { name: "Spark", role: "You help the team." })).agent.agentId as string;
    const rhoda = await join(d, "rhoda");
    const sara = await join(d, "sara");
    assert.equal((await door(d, rhoda.token, "unlock", rhoda.personKey)).status, 204);
    const plan = noPlan ? "" : await connectClaude(d, rhoda.token, "Rhoda_Claude");
    const paid = (await ok(d, rhoda.token, "providers.add", { providerKey: "anthropic", connection: "api_key", apiKey: "sk-ant-api03-FAKEmemberPAIDkey0123456789abcdef", name: "Rhoda paid", scope: "mine" })).provider.handle as string; // secret-scan: fake
    const post = (threadId: string, body: string, token = rhoda.token): Promise<unknown> => ok(d, token, "chat.post", { threadId, body, mentions: [{ kind: "agent", id: agentId }] });
    const settle = async (n = 40) => { for (let i = 0; i < n; i++) { await d.hooks?.pump?.(); await new Promise((r) => setTimeout(r, 100)); } };
    const needs = async (token = rhoda.token): Promise<Ask[]> => (((await api(d, token, "tasks.list", { scope: "mine" })).data.tasks ?? []) as Ask[]).filter((t) => t.title.startsWith("Use "));
    await fn({ d, tried, agentId, rhoda, sara, plan, paid, post, settle, needs });
  } finally { await d.stop(); fs.rmSync(dir, { recursive: true, force: true }); }
}
export const newChat = async (s: Scene): Promise<string> => (await ok(s.d, s.rhoda.token, "chat.start", { kind: "chat", agentIds: [s.agentId] })).thread.threadId as string;


export const used = (s: Scene): boolean => s.tried.some((x) => x.startsWith(s.paid));
export const channel = async (s: Scene): Promise<{ mainThreadId: string }> => (await ok(s.d, s.d.token, "channels.create", { name: "launch", visibility: "public", memberIds: [s.rhoda.personId, s.sara.personId], agentIds: [s.agentId] })).channel;
