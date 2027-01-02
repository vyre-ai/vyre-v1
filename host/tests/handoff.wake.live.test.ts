// An agent hands work to another agent, on a booted daemon with the model vendor stand-in: when the other agent's turn ends, the caller is woken in the chat it was working in, with the other's final words (or why it
// stopped and what to do next). Before this, the caller got a thread id back and nothing ever woke it. Fakes only: the vendor is a local server.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fakePlatform } from "../src/platform/index.ts";
import type { FetchFn } from "../src/platform/probes.ts";
import { loadConfig } from "../src/daemon/config.ts";
import { CODE_ROOT, startDaemon } from "../src/daemon/daemon.ts";
import type { Daemon } from "../src/daemon/daemon.ts";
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

const LEAD_MODEL = "openai/gpt-4o-mini";
const OTHER_MODEL = "openai/gpt-4o";
const THIRD_MODEL = "openai/gpt-4.1";

type Step = { text?: string; call?: { name: string; args: unknown }; fail?: boolean };
type Who = "lead" | "other" | "third";
/** The OpenAI endpoint, answering each request from the queue of the agent that asked, told apart by its model. */
async function vendor() {
  const queues = { lead: [] as Step[], other: [] as Step[], third: [] as Step[] };
  const requests: Array<{ who: Who; body: string }> = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const model = body.startsWith("{") ? String((JSON.parse(body) as { model?: string }).model ?? "") : "";
      const who: Who = model.endsWith("gpt-4o") ? "other" : model.endsWith("gpt-4.1") ? "third" : "lead";
      requests.push({ who, body });
      const next = queues[who].shift() ?? { text: "ok" };
      if (next.fail) {
        res.writeHead(400, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: { message: "bad request from the stand-in", type: "invalid_request_error" } }));
        return;
      }
      res.writeHead(200, { "content-type": "text/event-stream" });
      const chunk = (o: unknown): void => {
        res.write(`data: ${JSON.stringify(o)}\n\n`);
      };
      if (next.call) {
        const fn = { name: next.call.name, arguments: JSON.stringify(next.call.args) };
        chunk({
          id: "1",
          choices: [
            {
              index: 0,
              delta: { role: "assistant", tool_calls: [{ index: 0, id: `call_${requests.length}`, type: "function", function: fn }] },
            },
          ],
        });
        chunk({ id: "1", choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }], usage: USAGE });
      } else {
        chunk({ id: "1", choices: [{ index: 0, delta: { role: "assistant", content: next.text ?? "" } }] });
        chunk({ id: "1", choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: USAGE });
      }
      res.write("data: [DONE]\n\n");
      res.end();
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return {
    queues,
    requests,
    base: `http://127.0.0.1:${(server.address() as { port: number }).port}`,
    close: () => {
      server.close();
      server.closeAllConnections();
    },
  };
}
const USAGE = { prompt_tokens: 50, completion_tokens: 20, total_tokens: 70 };

function boot(dir: string): Promise<Daemon> {
  return startDaemon({
    config: loadConfig(
      ["--data-dir", dir, "--port", "0", "--space", "spc_handoff", "--space-name", "Space", "--space-kind", "team"],
      {},
      "1.2.3",
    ),
    codeRoot: CODE_ROOT,
    platform: fakePlatform({
      os: "linux",
      hostname: "onb-handoff",
      free: 80e9,
      commands: {
        [`findmnt -n -o SOURCE --target ${dir}`]: { stdout: "/dev/mapper/vyre\n" },
        "lsblk -s -n -o TYPE /dev/mapper/vyre": { stdout: "crypt\n" },
      },
    }),
    fetch: caddyFetch,
    intervals: { fast: 3_600_000, slow: 3_600_000, encryption: 3_600_000, commands: 3_600_000, hooks: 3_600_000 },
    vault: { secret: async () => KEY, signRs256: async () => "" },
    // providers.add asks the provider whether it accepts a key before saving it: a stand-in answers, so the test reaches no outside service
    providerFetch: (async () =>
      new Response(JSON.stringify({ data: [{ id: "gpt-4o-mini" }] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })) as unknown as typeof fetch,
  } as Parameters<typeof startDaemon>[0]);
}

/** The parts of an answer this test reads. */
type Data = { session: { token: string }; provider: { id: string }; agent: { agentId: string }; thread: { threadId: string }; messages?: Message[] };
type Reply = { status: number; data: Data };
async function call(d: Daemon, token: string | null, cap: string, input: unknown): Promise<Reply> {
  const r = await fetch(`${d.url}/v1/${cap.replaceAll(".", "/")}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(input),
  });
  const body = (await r.json()) as { data?: Data };
  return { status: r.status, data: body.data ?? (body as Data) };
}
async function waitFor<T>(d: Daemon, f: () => Promise<T | null>, ms = 45_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    await d.hooks?.pump?.();
    const v = await f();
    if (v !== null) return v;
    if (Date.now() > end) throw new Error("waitFor: it never happened");
    await new Promise<void>((r) => setTimeout(r, 200));
  }
}

type Message = { body?: string; author?: { id?: string }; messageId: string };

test("walk: work one agent hands to another comes back and wakes the caller, through a chain, after a failure, and with no going round", async () => {
  const v = await vendor();
  const realFetch = globalThis.fetch;
  globalThis.fetch = ((u: unknown, i?: RequestInit) => {
    const url = String((u as { url?: string })?.url ?? u);
    return realFetch(
      url.startsWith("https://api.openai.com") ? url.replace("https://api.openai.com", v.base) : (u as string),
      i,
    );
  }) as typeof fetch;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-handoff-"));
  const d = await boot(dir);
  try {
    const code = decodeURIComponent(new URL(d.claim!.url).pathname.split("/").pop() ?? "");
    const device = { deviceName: "Mac", deviceClass: "desktop" };
    const claimed = await call(d, null, "identity.claim_owner", {
      code,
      spaceId: "spc_handoff",
      username: "dana",
      displayName: "Dana Reyes",
      password: PASSWORD,
      ...device,
      keys: KEYS,
    });
    assert.equal(claimed.status, 200);
    const token = (await call(d, null, "identity.sign_in", { username: "dana", password: PASSWORD, ...device })).data
      .session.token as string;
    await fetch(`${d.url}/local/vault/key/unlock`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({
        key: Buffer.from(globalThis.crypto.getRandomValues(new Uint8Array(32))).toString("base64"),
      }),
    });
    const ok = async (cap: string, input: unknown): Promise<Data> => {
      const r = await call(d, token, cap, input);
      assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r.data)}`);
      return r.data;
    };
    const leadId = await ownAgent((cap, input) => ok(cap, input));
    const provider = await ok("providers.add", {
      idempotencyKey: "ho-provider",
      providerKey: "openai",
      connection: "api_key",
      apiKey: KEY,
      scope: "mine",
    });
    await ok("providers.set_space_use", { idempotencyKey: "ho-use", providerId: provider.provider.id, allow: true });
    await ok("agents.update", { idempotencyKey: "ho-m1", agentId: leadId, patch: { model: LEAD_MODEL } });
    const make = async (name: string, model: string): Promise<string> => {
      const id = (await ok("agents.create", { name, sharing: "me", idempotencyKey: `ho-${name}` })).agent.agentId as string;
      await ok("agents.update", { idempotencyKey: `ho-m-${name}`, agentId: id, patch: { model } });
      return id;
    };
    const otherId = await make("Reviewer", OTHER_MODEL);
    const thirdId = await make("Checker", THIRD_MODEL);

    const messages = async (threadId: string): Promise<Message[]> => (await ok("chat.messages.list", { threadId })).messages ?? [];
    const ask = async (key: string): Promise<string> => {
      const threadId = (await ok("chat.start", { kind: "chat", agentIds: [leadId], title: key, idempotencyKey: `chat-${key}` }))
        .thread.threadId as string;
      await ok("chat.post", {
        threadId,
        body: "LEADASK have Reviewer check the renewal date",
        mentions: [{ kind: "agent", id: leadId }],
        idempotencyKey: `post-${key}`,
      });
      return threadId;
    };
    const said = (threadId: string, words: string): Promise<Message> =>
      waitFor(d, async () => (await messages(threadId)).find((m) => (m.body ?? "").includes(words)) ?? null);
    const reads = (who: Who, words: string): number => v.requests.filter((r) => r.who === who && r.body.includes(words)).length;
    const handTo = (agentId: string, note: string): Step => ({ call: { name: "handoff", args: { toAgentId: agentId, note } } });
    const settle = async (): Promise<void> => {
      for (let i = 0; i < 15; i++) {
        await d.hooks?.pump?.();
        await new Promise<void>((r) => setTimeout(r, 200));
      }
    };

    // one hand on: the caller reads the final words in its own chat, once
    v.queues.lead.push(handTo(otherId, "NOTE-ONE: when does the lease renew?"), { text: "I passed it to Reviewer." }, { text: "LEADGOT one." });
    v.queues.other.push({ text: "REVIEWFINAL-ONE the lease renews on 1 March." });
    const one = await ask("one");
    await said(one, "LEADGOT one.");
    assert.equal(reads("lead", "REVIEWFINAL-ONE"), 1, "the caller's next turn reads the other agent's final words, once");
    assert.equal((await said(one, "REVIEWFINAL-ONE")).author?.id, otherId, "the result is in the caller's chat, as the other agent's own line");

    // a chain, and no going round: Reviewer cannot hand it straight back, asks Checker instead, and the caller hears only the real result
    v.queues.lead.push(handTo(otherId, "NOTE-TWO: check the date"), { text: "I passed it to Reviewer." }, { text: "LEADGOT two." });
    v.queues.other.push(
      handTo(leadId, "NOTE-BACK: you do it"),
      handTo(thirdId, "NOTE-THREE: read the lease"),
      { text: "INTERIM I asked Checker." },
      { text: "REVIEWFINAL-TWO Checker says 1 March." },
    );
    v.queues.third.push({ text: "CHECKFINAL 1 March." });
    const two = await ask("two");
    await said(two, "LEADGOT two.");
    await settle();
    assert.ok(reads("other", "answer here instead of handing it back") >= 1, "handing straight back is refused, with what to do");
    assert.ok(reads("other", "CHECKFINAL 1 March.") >= 1, "the middle agent is woken by the third one's words");
    assert.equal(reads("lead", "INTERIM I asked Checker."), 0, "the caller is not woken while its helper still waits on another");
    assert.equal(reads("lead", "REVIEWFINAL-TWO"), 1, "and is woken once with the result");

    // a side thread the caller gave itself comes back the same way
    v.queues.lead.push(
      { call: { name: "handoff", args: { note: "NOTE-SIDE: list the dates" } } },
      { text: "SIDEWORDS one date, 1 March." },
      { text: "SIDEWORDS one date, 1 March." },
      { text: "LEADGOT side." },
    );
    const side = await ask("side");
    await said(side, "LEADGOT side.");
    assert.equal(reads("lead", "Your side thread"), 1, "the caller reads what its side thread found, once");

    // it fails: the caller is woken with why and what to do next
    v.queues.lead.push(handTo(otherId, "NOTE-FOUR: check again"), { text: "I passed it to Reviewer." }, { text: "LEADGOT four." });
    v.queues.other.push({ fail: true }, { fail: true }, { fail: true }, { fail: true });
    const four = await ask("four");
    await said(four, "LEADGOT four.");
    v.queues.other.length = 0;
    assert.equal(reads("lead", "could not finish. "), 1, "the caller reads that it stopped");
    assert.equal(reads("lead", "Nothing runs again by itself"), 1, "and what to do next");
  } finally {
    globalThis.fetch = realFetch;
    v.close();
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
