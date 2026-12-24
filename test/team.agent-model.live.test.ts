// "Thinks with" on an agent's page, on a booted Team Space daemon, through the Team screen's own live map: the owner and a member managing their own agent see the models of the Space's account,
// pick one, and the agent's next reply really goes out on that model. Only the model vendor is a stub, an OpenAI-compatible server on this machine.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { CORE_SPACE } from "../fixtures/seed/core/index.ts";
import { loadConfig } from "../host/src/daemon/config.ts";
import { createTestClock } from "../ui/src/v2/clock.ts";
import { createLiveProvider } from "../ui/src/v2/provider/live.ts";
import { maps } from "../ui/src/v2/team/live.ts";
import { boot, hostLog, seededDir, stop, waitFor } from "./support/eco-live.ts";

const KEY = "ocg-space-FAKEkey-0123456789abcdefGHIJ"; // secret-scan: fake
const WHO = ["usr_olivia", "usr_mia"];

/** Lists two models and answers every turn; `asked` holds the model of each request. */
async function vendor(asked: string[]): Promise<{ base: string; close(): Promise<void> }> {
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += String(c)));
    req.on("end", () => {
      if (req.method === "GET") return void res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ data: [{ id: "glm-test" }, { id: "kimi-test" }] }));
      asked.push(String((JSON.parse(raw) as { model?: string }).model));
      const chunk = (delta: unknown, finish: string | null) => `data: ${JSON.stringify({ id: "c1", object: "chat.completion.chunk", choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;
      res.writeHead(200, { "content-type": "text/event-stream" }).end(`${chunk({ role: "assistant", content: "done" }, null)}${chunk({}, "stop")}data: [DONE]\n\n`);
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return {
    base: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`,
    close: () => new Promise<void>((r) => (server.closeAllConnections(), server.close(() => r()))),
  };
}

test("the model picked on an agent's page is the one its next reply goes out on", async () => {
  const asked: string[] = [];
  const stub = await vendor(asked);
  const dir = seededDir();
  const owner = { v: "" };
  const d = await boot(dir, undefined as never, {
    vault: undefined,
    engineOpenSession: undefined,
    config: loadConfig(["--data-dir", dir, "--port", "0", "--role", "space,device"], {}, "1.2.3"),
    session: (headers: Record<string, string | undefined>) => {
      const t = String(headers["authorization"] ?? "").replace(/^Bearer /, "");
      const id = t === owner.v ? "usr_olivia" : t;
      return WHO.includes(id) ? { space: CORE_SPACE, principal: { kind: "person" as const, id }, device: "agent-model-live" } : null;
    },
  });
  owner.v = d.token;
  const call = async <T = unknown>(who: string, cap: string, input: unknown): Promise<T> => {
    const r = await fetch(`${d.url}/v1/${cap.replaceAll(".", "/")}`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${who}` },
      body: JSON.stringify(input),
    });
    const b = (await r.json()) as { data?: unknown };
    assert.equal(r.status, 200, `${who} ${cap}: ${r.status} ${JSON.stringify(b)}`);
    return b.data as T;
  };
  try {
    const unlock = await fetch(`${d.url}/local/vault/key/unlock`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${d.token}` },
      body: JSON.stringify({ key: Buffer.from(globalThis.crypto.getRandomValues(new Uint8Array(32))).toString("base64") }),
    });
    assert.equal(unlock.status, 204);
    const ep = await call<{ endpoint: { key: string } }>("usr_olivia", "providers.custom_add", { idempotencyKey: "am-ep", name: "Stub Go", baseUrl: stub.base, apiKey: KEY, scope: "mine" });
    await call("usr_olivia", "providers.space_key.set", { idempotencyKey: "am-key", providerKey: ep.endpoint.key, apiKey: KEY });
    await call("usr_olivia", "engine.pool.status", {});

    for (const who of WHO) {
      const agentId = (await call<{ agent: { agentId: string } }>(who, "agents.create", { name: `Spark ${who.slice(4)}`, role: "You help.", idempotencyKey: `am-${who}` })).agent.agentId;
      const screen = createLiveProvider({ call: (cap: string, input: unknown) => call(who, cap, input) } as never, maps, createTestClock(0));
      const { models } = (await screen.get("team.models", { id: agentId })) as { models: { id: string }[] };
      assert.deepEqual(models.map((m) => m.id), ["glm-test", "kimi-test"], `${who} is offered the Space account's models`);
      await screen.act("team.model", { id: agentId, model: "kimi-test" });
      assert.equal(((await screen.get("team.profile", { id: agentId })) as { model?: string }).model, "kimi-test");

      const threadId = (await call<{ thread: { threadId: string } }>(who, "chat.start", { kind: "chat", agentIds: [agentId], idempotencyKey: `am-${who}-s` })).thread.threadId;
      const before = asked.length;
      await call(who, "chat.post", { threadId, body: "hello", mentions: [{ kind: "agent", id: agentId }], idempotencyKey: `am-${who}-p` });
      await waitFor(
        async () => {
          await d.hooks?.pump?.();
          const { messages: ms } = await call<{ messages: { author?: { kind?: string }; body?: string }[] }>(who, "chat.messages.list", { threadId });
          return ms.find((m) => m.author?.kind === "agent" && (m.body ?? "") !== "") ?? null;
        },
        40_000,
        () => hostLog(d),
      );
      assert.equal(asked[before], "kimi-test", `${who}'s turn went out on the picked model`);
    }
  } finally {
    await stop(d);
    await stub.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
