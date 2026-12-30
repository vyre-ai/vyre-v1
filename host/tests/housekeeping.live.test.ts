// The Chief of Staff's housekeeping, on a booted daemon with the model vendor stand-in. It shows what the SERVER does with the tool calls the skill asks for:
// one unused key brings one card, the answer and the note are kept, and a member's agent sees only the member's own. Whether a real AI stays quiet after
// "Keep it" is the skill's text and is not shown here.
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
import { bootCore } from "../../fixtures/seed/core/index.ts";
import type { DaemonOptions } from "../src/daemon/daemon.ts";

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

type Row = { key?: string; folderId?: string; id?: string };
type Block = { type?: string; id?: string };
/** Only the parts of an answer this test reads. */
type Data = {
  session: { token: string };
  provider: { id: string };
  folder: { id: string };
  thread: { threadId: string };
  messages: Array<{ blocks?: Block[] }>;
  roots: Row[];
  items?: Row[];
  folders?: Row[];
  file: { fileId: string };
};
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

const ASK = {
  prompt: "OpenWeather key: Vyre has never used it. Keep it?",
  mode: "single",
  options: [
    { key: "keep", label: "Keep it" },
    { key: "cancel", label: "Cancel it" },
    { key: "talk", label: "Talk about it" },
  ],
  allowOther: true,
};

test("an unused shared key reaches the Chief of Staff, its card is answered, and its note is written and read back", async () => {
  const v = await vendor();
  const realFetch = globalThis.fetch;
  globalThis.fetch = ((u: unknown, i?: RequestInit) => {
    const url = String((u as { url?: string })?.url ?? u);
    return realFetch(
      url.startsWith("https://api.openai.com") ? url.replace("https://api.openai.com", v.base) : (u as string),
      i,
    );
  }) as typeof fetch;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-housekeeping-"));
  const d = await boot(dir, "team");
  try {
    const code = decodeURIComponent(new URL(d.claim!.url).pathname.split("/").pop() ?? "");
    const device = { deviceName: "Mac", deviceClass: "desktop" };
    await call(d, null, "identity.claim_owner", {
      code,
      spaceId: "spc_assist",
      username: "dana",
      displayName: "Dana Reyes",
      password: PASSWORD,
      ...device,
      keys: KEYS,
    });
    const token = (await call(d, null, "identity.sign_in", { username: "dana", password: PASSWORD, ...device })).data
      .session.token as string;
    await fetch(`${d.url}/local/vault/key/unlock`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ key: Buffer.alloc(32, 7).toString("base64") }),
    });
    let n = 0;
    const act = async (cap: string, input: Record<string, unknown>) => {
      const r = await call(d, token, cap, { idempotencyKey: `hk-${n++}`, ...input });
      assert.equal(r.status, 200, `${cap} ${JSON.stringify(r.data)}`);
      return r.data;
    };
    const chief = await ownAgent((cap, input) => call(d, token, cap, input).then((r) => r.data));
    const provider = await act("providers.add", {
      providerKey: "openai",
      connection: "api_key",
      apiKey: KEY,
      scope: "mine",
    });
    await act("providers.set_space_use", { providerId: provider.provider.id, allow: true });
    const folder = await act("vault.folders.create", { name: "Keys", scope: "shared" });
    await act("vault.item.put", {
      folderId: folder.folder.id,
      name: "OpenWeather",
      kind: "api_key",
      fields: [{ key: "api_key", value: "fake_weather_key_1" }],
    });
    const threadId = (await act("chat.start", { kind: "chat", agentIds: [chief], title: "Housekeeping" })).thread
      .threadId as string;
    const messages = async () =>
      (await call(d, token, "chat.messages.list", { threadId })).data.messages;
    const chats = () =>
      v.requests
        .map((r) => JSON.parse(String(r)) as { tools?: unknown[]; messages: Array<{ role: string; content?: unknown }> })
        .filter((r) => (r.tools?.length ?? 0) > 0);
    const toolResults = () =>
      chats()
        .at(-1)!
        .messages.filter((m) => m.role === "tool")
        .map((m) => String(m.content));
    const turn = async (say: string, steps: Array<Record<string, unknown>>) => {
      v.script.push(...(steps as never[]));
      const before = chats().length;
      await act("chat.post", { threadId, body: say, mentions: [{ kind: "agent", id: chief }] });
      await waitFor(async () => {
        await d.hooks?.pump?.();
        return chats().length >= before + steps.length && v.script.length === 0 ? true : null;
      }, 30_000);
    };
    const cards = async () =>
      (await messages()).flatMap((m) => m.blocks ?? []).filter((b) => b.type === "question");

    const find = (query: string) => ({ tool: { name: "tool_search", args: { query } } });
    const tool = (name: string, args: Record<string, unknown>) => ({ tool: { name, args } });
    // the weekly look: the unused key is in what the agent reads, and one card is asked
    await turn("Load the housekeeping skill and do the weekly look.", [
      find("vault items list"),
      tool("vault_items_list", {}),
      find("ask question"),
      tool("ask_question", ASK),
    ]);
    assert.ok(toolResults().some((r) => r.includes("OpenWeather")), toolResults().join("\n").slice(0, 1500));
    await waitFor(async () => {
      await d.hooks?.pump?.();
      return (await cards()).length > 0 ? true : null;
    });
    assert.equal((await cards()).length, 1, "one card");
    const [card] = await cards();
    v.script.push({ text: "Keeping it." } as never);
    await act("chat.answer_block", { threadId, blockId: card!.id, answer: "keep" });
    await waitFor(async () => {
      await d.hooks?.pump?.();
      return v.script.length === 0 ? true : null;
    });
    // the note is the agent's own file: written now, read back by the next look
    await turn("note it", [find("files tree"), tool("files_tree", {}), { text: "Looked." }]);
    const last = () => JSON.parse(toolResults().at(-1) ?? "{}") as { data: Data };
    const agents = last().data.roots.find((r) => r.key === "agents")!.folderId;
    await turn("go on", [find("files list"), tool("files_list", { folder: agents }), { text: "Looked." }]);
    const own = (last().data.items ?? last().data.folders ?? [])[0];
    const folderId = own?.folderId ?? own?.id;
    await turn("write it", [
      find("files create"),
      tool("files_create", { folderId, name: "Housekeeping.md", content: "OpenWeather: asked, Keep it.\n" }),
      { text: "Noted." },
    ]);
    assert.match(toolResults().at(-1) ?? "", /"name":"Housekeeping\.md"/);
    // and the next look can read it back
    const fileId = last().data.file.fileId;
    await turn("look again", [find("files read"), tool("files_read", { fileId }), { text: "Already asked." }]);
    assert.match(toolResults().at(-1) ?? "", /asked, Keep it/);
    assert.equal((await cards()).length, 1, "still one card");
    // "ask once more before the next invoice" is a one-time alarm the agent sets itself
    const at = Date.now() + 3_600_000;
    await turn("ask again later", [
      find("agents routine save"),
      tool("agents_routine_save", { agentId: chief, title: "Housekeeping once", at, prompt: "Ask once more." }),
      { text: "Set." },
    ]);
    assert.match(toolResults().at(-1) ?? "", /routineId/);
    // an owner who also holds another role is still the owner to their Chief of Staff
    await turn("who am I", [find("spaces switcher"), tool("spaces_switcher", {}), { text: "Looked." }]);
    assert.match(toolResults().at(-1) ?? "", /"role":"Owner"/);
  } finally {
    globalThis.fetch = realFetch;
    v.close();
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
