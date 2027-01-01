// "Let Vyre pick who answers" on a booted daemon, with the real Vault, account resolution and API driver (only the model vendor is a stub on this machine). It proves what a scripted test can not: the
// server really lets the bridge list the Space's AI account and ask it, and a message left waiting for that answer is not lost when the server stops.
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { CORE_SPACE } from "../fixtures/seed/core/index.ts";
import { loadConfig } from "../host/src/daemon/config.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";
import { boot, seededDir, stop, waitFor } from "./support/eco-live.ts";

type J = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const SPACE_KEY = "ocg-space-FAKEkey-0123456789abcdefGHIJ"; // secret-scan: fake
const OWNER_KEY = "ocg-owner-FAKEkey-9876543210zyxwvuTSRQ"; // secret-scan: fake
const VAULT = Buffer.alloc(32, 7).toString("base64");

/** Chat Completions on loopback. The question who should answer gets the number Docs has in the list, and no answer at all while `hold` is on; every other request gets a short answer. */
async function vendor(state: { asked: number; hold: boolean }): Promise<{ base: string; close(): Promise<void> }> {
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += String(c)));
    req.on("end", () => {
      if (req.method === "GET") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ data: [{ id: "glm-test" }] }));
        return;
      }
      const pick = raw.includes("You choose which one agent");
      if (pick) state.asked++;
      if (pick && state.hold) return;
      const chunk = (d: unknown, finish: string | null = null) => `data: ${JSON.stringify({ id: "c1", object: "chat.completion.chunk", choices: [{ index: 0, delta: d, finish_reason: finish }] })}\n\n`;
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.end(chunk({ role: "assistant", content: pick ? (/(\d+)\. Docs:/.exec(raw)?.[1] ?? "0") : "here is my answer" }) + chunk({}, "stop") + `data: ${JSON.stringify({ id: "c1", choices: [], usage: { prompt_tokens: 4, completion_tokens: 1 } })}\n\ndata: [DONE]\n\n`);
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

test("Vyre picks an agent on the Space's account, and a stop in the middle loses no message", { timeout: 240_000 }, async () => {
  const state = { asked: 0, hold: false };
  const stub = await vendor(state);
  const dir = seededDir();
  const owner = { v: "" };
  const start = async (): Promise<Daemon> => {
    const d = await boot(dir, undefined as never, {
      vault: undefined,
      engineOpenSession: undefined,
      config: loadConfig(["--data-dir", dir, "--port", "0", "--role", "space,device"], {}, "1.2.3"),
      session: (headers: Record<string, string | undefined>) => {
        const t = String(headers["authorization"] ?? "").replace(/^Bearer /, "");
        return t === owner.v ? { space: CORE_SPACE, principal: { kind: "person" as const, id: "usr_olivia" }, device: "pick-live" } : null;
      },
    });
    owner.v = d.token;
    const unlock = await fetch(`${d.url}/local/vault/key/unlock`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${d.token}` }, body: JSON.stringify({ key: VAULT }) });
    assert.equal(unlock.status, 204);
    return d;
  };
  let d = await start();
  let n = 0;
  const ok = async (cap: string, input: Record<string, unknown> = {}): Promise<J> => {
    const r = await fetch(`${d.url}/v1/${cap.replaceAll(".", "/")}`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${d.token}` }, body: JSON.stringify({ idempotencyKey: `pw-${++n}`, ...input }) });
    const b = (await r.json()) as { data?: J };
    assert.equal(r.status, 200, `${cap}: ${JSON.stringify(b).slice(0, 300)}`);
    return b.data ?? b;
  };
  try {
    const ep = await ok("providers.custom_add", { name: "Stub", baseUrl: stub.base, apiKey: OWNER_KEY, scope: "mine" });
    await ok("providers.space_key.set", { providerKey: ep.endpoint.key, apiKey: SPACE_KEY });
    const books = (await ok("agents.create", { name: "Books", role: "use me for invoices" })).agent.agentId as string;
    const docs = (await ok("agents.create", { name: "Docs", role: "use me for contracts" })).agent.agentId as string;
    const room = async (): Promise<string> => {
      const threadId = (await ok("chat.start", { kind: "chat", agentIds: [books, docs] })).thread.threadId as string;
      // the first agent leads a new chat, and a lead answers without anyone being picked
      await ok("threads.agent_settings.set", { threadId, agentId: books, mode: "listen" });
      await ok("threads.set_pick_who", { threadId, on: true });
      return threadId;
    };
    const messages = async (threadId: string): Promise<J[]> => (await ok("chat.messages.list", { threadId, limit: 50 })).messages;
    const answeredBy = (ms: J[]) => ms.filter((m) => m.author?.kind === "agent" && (m.body ?? "") !== "").map((m) => m.author.id);
    const note = (ms: J[]) => ms.flatMap((m) => (m.blocks ?? []).filter((b: J) => b.type === "turn_status").map((b: J) => b.data.text));

    const first = await room();
    await ok("chat.post", { threadId: first, body: "Can someone check the lease?", mentions: [] });
    const ms = await waitFor(async () => {
      await d.hooks?.pump?.();
      const m = await messages(first);
      return answeredBy(m).length > 0 ? m : null;
    }, 60_000);
    assert.deepEqual(answeredBy(ms), [docs]);
    assert.ok(note(ms).includes("Vyre picked Docs to answer"), JSON.stringify(note(ms)));
    assert.equal(state.asked, 1);

    state.hold = true;
    const second = await room();
    await ok("chat.post", { threadId: second, body: "Can someone check the other lease?", mentions: [] });
    await ok("chat.post", { threadId: second, body: "and the invoices", mentions: [{ kind: "agent", id: books }] });
    await waitFor(async () => {
      await d.hooks?.pump?.();
      return state.asked === 2 ? true : null;
    }, 30_000);
    assert.deepEqual(answeredBy(await messages(second)), [], "the later message waits behind the one being asked about");
    await stop(d);
    state.hold = false;
    d = await start();
    const after = await waitFor(async () => {
      await d.hooks?.runPeriodic("engine.pick_waiting");
      await d.hooks?.pump?.();
      const m = await messages(second);
      return answeredBy(m).length > 0 ? m : null;
    }, 60_000);
    assert.deepEqual(answeredBy(after), [books]);
    assert.equal(state.asked, 2, "not asked twice");
  } finally {
    await stop(d);
    await stub.close();
  }
});
