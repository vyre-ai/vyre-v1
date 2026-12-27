// The answer of a finished automation, on a booted server with the model vendor stand-in: it stands once in its owner's chat with the agent, starts no turn, and the agent knows it when the owner writes back.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { bootCore } from "../../fixtures/seed/core/index.ts";
import { vendor } from "../../fixtures/model-vendor.ts";
import { fakePlatform } from "../src/platform/index.ts";
import type { FetchFn } from "../src/platform/probes.ts";
import { loadConfig } from "../src/daemon/config.ts";
import { CODE_ROOT, startDaemon } from "../src/daemon/daemon.ts";
import type { Daemon } from "../src/daemon/daemon.ts";

const caddyFetch: FetchFn = () =>
  Promise.resolve({ ok: true, status: 200, headers: { get: () => null }, text: () => Promise.resolve('{"apps":{"http":{}}}') });
delete process.env["VYRE_TEST_KEY_CHECK"];
const KEY = "sk-test-answer-0123456789abcdef"; // secret-scan: fake

/** Only the fields this test reads. */
interface Data {
  agent: { agentId: string };
  automation: { id: string };
  thread: { threadId: string };
  runId: string;
  run: { status: string };
  messages: Array<{ body?: string }>;
  turns: unknown[];
}

function boot(dir: string): Promise<Daemon> {
  return startDaemon({
    config: loadConfig(["--data-dir", dir, "--port", "0"], {}, "1.2.3"),
    codeRoot: CODE_ROOT,
    platform: fakePlatform({
      os: "linux",
      hostname: "answer",
      free: 80e9,
      commands: {
        [`findmnt -n -o SOURCE --target ${dir}`]: { stdout: "/dev/mapper/vyre\n" },
        "lsblk -s -n -o TYPE /dev/mapper/vyre": { stdout: "crypt\ndisk\n" },
        "docker info --format {{.ServerVersion}}": { stdout: "27.1.1\n" },
      },
    }),
    fetch: caddyFetch,
    intervals: { fast: 3_600_000, slow: 3_600_000, encryption: 3_600_000, commands: 3_600_000, hooks: 3_600_000 },
  });
}

test("the answer stands once in the owner's chat, wakes nobody, and the agent knows it when they write back", async () => {
  const v = await vendor();
  const realFetch = globalThis.fetch;
  globalThis.fetch = ((u: unknown, i?: RequestInit) => {
    const url = String((u as { url?: string })?.url ?? u);
    return realFetch(url.startsWith("https://api.openai.com") ? url.replace("https://api.openai.com", v.base) : (u as string), i);
  }) as typeof fetch;
  const core = bootCore();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-answer-"));
  core.store.db.exec("PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode = DELETE");
  fs.copyFileSync(core.file, path.join(dir, "events.db"));
  core.close();
  const d = await boot(dir);
  const post = (where: string, input: unknown): Promise<Response> =>
    fetch(`${d.url}${where}`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${d.token}` }, body: JSON.stringify(input) });
  const ok = async (cap: string, input: unknown): Promise<Data> => {
    const r = await post(`/v1/${cap.replaceAll(".", "/")}`, input);
    const body = (await r.json()) as { data?: unknown };
    assert.equal(r.status, 200, `${cap}: ${JSON.stringify(body)}`);
    return body.data as Data;
  };
  const until = async (what: string, look: () => Promise<boolean>): Promise<void> => {
    const end = Date.now() + 20_000;
    while (!(await look())) {
      assert.ok(Date.now() < end, `gave up waiting for ${what}`);
      await d.hooks?.pump?.();
      await new Promise((r) => setTimeout(r, 100));
    }
  };
  try {
    const key = Buffer.from(globalThis.crypto.getRandomValues(new Uint8Array(32))).toString("base64");
    assert.equal((await post("/local/vault/key/unlock", { key })).status, 204);
    await ok("providers.add", { idempotencyKey: "p", providerKey: "openai", connection: "api_key", apiKey: KEY, scope: "mine" });
    const { agentId } = (await ok("agents.create", { idempotencyKey: "a", name: "Writer", role: "You write short answers.", model: "openai/gpt-4o-mini", computer: false })).agent;
    // no notes are taken after an answer: that is a second reader, which asks the same stand-in
    await ok("agents.update", { agentId, patch: { captureMode: "off" }, idempotencyKey: "q" });
    const nodes = [{ id: "ask", key: "ai", input: { agentId, prompt: "Sum up the day." } }];
    const automationId = (await ok("automations.create", { idempotencyKey: "c", name: "My day", definition: { triggers: [{ key: "manual" }], nodes } })).automation.id;
    await ok("automations.set_enabled", { automationId, enabled: true });
    v.script.push({ text: "Three zebras called." });
    const { runId } = await ok("automations.run", { automationId, idempotencyKey: "r" });
    await until("the run to end", async () => (await ok("runs.get", { runId })).run.status === "succeeded");

    const { threadId } = (await ok("threads.main", { agentId, idempotencyKey: "m" })).thread;
    const bodies = async (): Promise<string[]> => (await ok("chat.messages.list", { threadId })).messages.map((m) => m.body ?? "");
    const answers = async (): Promise<string[]> => (await bodies()).filter((b) => b.includes("Three zebras called."));
    await until("the answer in the chat", async () => (await answers()).length > 0);
    assert.deepEqual(await answers(), ["I finished \u201cMy day\u201d:\n\nThree zebras called."]);
    assert.ok(d.db);
    const marks = d.db.all("SELECT source FROM gate_taint WHERE thread_id = ? AND cleared_at IS NULL", threadId);
    assert.deepEqual(marks.map((m) => (m as { source: string }).source), ["runs.step_io"], "the chat is marked before anybody writes in it");

    // everything that follows from it is done, and nobody asked a model
    for (let i = 0; i < 5; i++) await d.hooks?.pump?.();
    assert.equal(v.requests.length, 1, "its own answer does not wake the agent");
    assert.deepEqual((await ok("engine.turns.list", { threadId, limit: 5 })).turns, []);
    assert.equal((await answers()).length, 1);

    v.script.push({ text: "They were loud." });
    await ok("chat.post", { threadId, body: "How were they?", idempotencyKey: "w" });
    await until("the reply", async () => (await bodies()).some((b) => b.includes("They were loud.")));
    const sent = JSON.stringify((JSON.parse(v.requests[1]!) as { messages: unknown }).messages);
    assert.match(sent, /Three zebras called\./, "the agent is told what it answered");
    assert.equal((await answers()).length, 1);
  } finally {
    globalThis.fetch = realFetch;
    v.close();
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
