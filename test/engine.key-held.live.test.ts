// A turn whose AI key use is held for a person's approval (an owner's Gate rule on providers.space_key.use), on a booted daemon with the real Vault, account resolution and API driver (only the model
// vendor is a stub). While held the chat says it is waiting for the person's OK, not that the sign-in must be redone, and the provider is not called. When the owner approves, the parked turn resumes and the
// provider is called once, and the member gets the reply.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { CORE_SPACE } from "../fixtures/seed/core/index.ts";
import { loadConfig } from "../host/src/daemon/config.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";
import { boot, hostLog, seededDir, stop, waitFor } from "./support/eco-live.ts";

const SPACE_KEY = "ocg-space-FAKEkey-0123456789abcdefGHIJ"; // secret-scan: fake
const OWNER_KEY = "ocg-owner-FAKEkey-9876543210zyxwvuTSRQ"; // secret-scan: fake
const WHO = ["usr_olivia", "usr_mia"];

interface Seen {
  url: string;
  auth: string;
  model?: string;
  sys?: string;
}

/** Chat Completions on loopback: lists one model for either key and answers "<who> on the space key" (who is the last user line), with usage, for the Space key only. */
async function vendor(seen: Seen[], out: Set<string> = new Set()): Promise<{ base: string; close(): Promise<void> }> {
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => {
      raw += String(c);
    });
    req.on("end", () => {
      const auth = String(req.headers["authorization"] ?? "");
      const body =
        raw === "" ? {} : (JSON.parse(raw) as { model?: string; messages?: Array<{ role: string; content: unknown }> });
      seen.push({
        url: req.url ?? "",
        auth,
        ...(body.model ? { model: body.model } : {}),
        sys: String(typeof body.messages?.[0]?.content === "string" ? body.messages![0]!.content : "").slice(0, 60),
      });
      if (auth !== `Bearer ${SPACE_KEY}` && auth !== `Bearer ${OWNER_KEY}`) {
        res.writeHead(401, { "content-type": "application/json" });
        res.end('{"error":"bad key"}');
        return;
      }
      if (req.method === "GET" && req.url === "/v1/models") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ data: [{ id: "glm-test" }, { id: "kimi-test" }] }));
        return;
      }
      if (req.method === "POST" && req.url === "/v1/chat/completions") {
        // a model out of its usage on the plan: 429 with when it comes back, the way a plan with a quota answers
        if (body.model && out.has(body.model)) {
          res.writeHead(429, { "content-type": "application/json", "retry-after": "900" });
          res.end('{"error":{"message":"usage limit reached for this model"}}');
          return;
        }
        const last = [...(body.messages ?? [])].reverse().find((m) => m.role === "user");
        const said = typeof last?.content === "string" ? last.content : JSON.stringify(last?.content ?? "");
        const who = /from (\w+)/.exec(said)?.[1] ?? "someone";
        const chunk = (d: unknown, finish: string | null = null) =>
          `data: ${JSON.stringify({ id: "c1", object: "chat.completion.chunk", choices: [{ index: 0, delta: d, finish_reason: finish }] })}\n\n`;
        res.writeHead(200, { "content-type": "text/event-stream" });
        res.end(
          chunk({ role: "assistant", content: `${who} on the space key` }) +
            chunk({}, "stop") +
            `data: ${JSON.stringify({ id: "c1", choices: [], usage: { prompt_tokens: 40, completion_tokens: 6 } })}\n\ndata: [DONE]\n\n`,
        );
        return;
      }
      res.writeHead(404);
      res.end();
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return {
    base: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`,
    close: () =>
      new Promise<void>((r) => {
        server.closeAllConnections();
        server.close(() => r());
      }),
  };
}

const as =
  (d: Daemon) =>
  async (who: string, cap: string, input: unknown): Promise<{ status: number; data: any }> => { // standard-ok: a test reads the untyped JSON of a response
    // eslint-disable-line @typescript-eslint/no-explicit-any
    const r = await fetch(`${d.url}/v1/${cap.replaceAll(".", "/")}`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${who}` },
      body: JSON.stringify(input),
    });
    const b = (await r.json()) as { data?: unknown };
    return { status: r.status, data: b.data ?? b };
  };

test("a held key use parks the turn and says so, and the approval resumes it: the provider is called once", async () => {
  const seen: Seen[] = [];
  const stub = await vendor(seen);
  const dir = seededDir();
  const owner = { v: "" };
  const d = await boot(dir, undefined as never, {
    vault: undefined,
    engineOpenSession: undefined,
    config: loadConfig(["--data-dir", dir, "--port", "0", "--role", "space,device"], {}, "1.2.3"),
    session: (headers: Record<string, string | undefined>) => {
      const t = String(headers["authorization"] ?? "").replace(/^Bearer /, "");
      const id = t === owner.v ? "usr_olivia" : t;
      return WHO.includes(id)
        ? { space: CORE_SPACE, principal: { kind: "person" as const, id }, device: "key-held-live" }
        : null;
    },
  });
  owner.v = d.token;
  const api = as(d);
  const turns = (): Seen[] => seen.filter((s) => s.url === "/v1/chat/completions" && !(s.sys ?? "").startsWith("You keep one person") && !(s.sys ?? "").startsWith("You name a chat"));
  try {
    const unlock = await fetch(`${d.url}/local/vault/key/unlock`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${d.token}` },
      body: JSON.stringify({ key: Buffer.from(globalThis.crypto.getRandomValues(new Uint8Array(32))).toString("base64") }),
    });
    assert.equal(unlock.status, 204);
    const ep = await api("usr_olivia", "providers.custom_add", { idempotencyKey: "kh-ep", name: "Stub Go", baseUrl: stub.base, apiKey: OWNER_KEY, scope: "mine" });
    assert.equal(ep.status, 200, JSON.stringify(ep.data));
    const set = await api("usr_olivia", "providers.space_key.set", { idempotencyKey: "kh-set", providerKey: ep.data.endpoint.key, apiKey: SPACE_KEY });
    assert.equal(set.status, 200, JSON.stringify(set.data));
    const agent = await api("usr_olivia", "agents.create", { name: "Spark", role: "You help the team.", idempotencyKey: "kh-agent" });
    const agentId = agent.data.agent.agentId as string;
    await api("usr_olivia", "engine.pool.status", {});
    // nothing holds this key by default: the owner sets a Gate rule of their own that holds an agent's use of it for the owner's OK
    const rule = await api("usr_olivia", "access.policies.set", { key: "gate.space-key", scope: "space", value: { act: "approve", approver: "owner", caps: ["providers.space_key.use"] } });
    assert.equal(rule.status, 200, JSON.stringify(rule.data));

    const th = await api("usr_mia", "chat.start", { kind: "chat", agentIds: [agentId], idempotencyKey: "kh-s" });
    const threadId = th.data.thread.threadId as string;
    await api("usr_mia", "chat.post", { threadId, body: "hello from mia", mentions: [{ kind: "agent", id: agentId }], idempotencyKey: "kh-p" });

    // the hold waits on the person whose agent asked, and its card is theirs to answer
    const hold = await waitFor(
      async () => {
        await d.hooks?.pump?.();
        const holds = ((await api("usr_mia", "gate.holds.list", { states: ["held"] })).data.holds ?? []) as Array<{ taskId: string; capName: string }>;
        return holds.find((h) => h.capName === "providers.space_key.use") ?? null;
      },
      40_000,
      () => hostLog(d),
    );
    const said = async (): Promise<string> => JSON.stringify((await api("usr_mia", "chat.messages.list", { threadId })).data.messages ?? []);
    // the chat's status line carries the code the screens say in words ("Waiting for your OK to use the Space's AI key", lib/words/failure.ts), not the sign-in code
    await waitFor(async () => ((await said()).includes('"code":"engine.key_held"') ? true : null), 15_000, () => hostLog(d));
    const whileHeld = await said();
    assert.ok(!whileHeld.includes("provider.auth_failed") && !/sign in again/i.test(whileHeld), "a held key is not a sign-in problem");
    assert.equal(turns().length, 0, "nothing reached the provider while the use was held");

    // the person the hold waits on (the one whose agent asked) approves: the parked turn goes on
    const approved = await api("usr_mia", "tasks.act", { taskId: hold.taskId, action: "approve" });
    assert.equal(approved.status, 200, JSON.stringify(approved.data));
    const reply = await waitFor(
      async () => {
        await d.hooks?.pump?.();
        const ms = (await api("usr_mia", "chat.messages.list", { threadId })).data.messages as Array<{ author?: { kind?: string }; body?: string }> | undefined;
        return ms?.find((m) => m.author?.kind === "agent" && (m.body ?? "") !== "")?.body ?? null;
      },
      40_000,
      () => hostLog(d),
    );
    assert.match(reply, / on the space key$/, "the agent answered on the Space key");
    assert.equal(turns().length, 1, "the provider was called once for the turn: not again for the approval, not twice for the wait");
    assert.ok(turns().every((s) => s.auth === `Bearer ${SPACE_KEY}`));
  } finally {
    await stop(d);
    await stub.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
