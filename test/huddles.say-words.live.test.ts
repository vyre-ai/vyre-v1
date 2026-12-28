// Speaking aloud in a huddle is writing into its chat: the same readers, the same question. A booted daemon with the real door; the model and ElevenLabs are stand-ins.
import test from "node:test";
import assert from "node:assert/strict";
import { API_KEY, boot, connect, hostLog, makeAgent, scriptedModel, seededDir, stop, waitFor } from "./support/eco-live.ts";
import { join } from "./member-key-kit.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";

const EL_KEY = "el_space_FAKEsecretVALUE0123456789abcdef"; // secret-scan: fake

function elevenlabs() {
  const spoken: string[] = [];
  return {
    spoken,
    fetch: async (url: string, init?: { body?: unknown }) => {
      if (url.startsWith("https://api.elevenlabs.io/v1/single-use-token/")) return { status: 200, text: async () => JSON.stringify({ token: "tok" }), arrayBuffer: async () => new ArrayBuffer(0) };
      spoken.push((JSON.parse(String(init?.body)) as { text: string }).text);
      return { status: 200, text: async () => "", arrayBuffer: async () => new Uint8Array(1_000).buffer };
    },
  };
}
const dig = (o: unknown, path: string): unknown => path.split(".").reduce<unknown>((x, k) => (x as Record<string, unknown> | undefined)?.[k], o);
const as = (d: Daemon) => async (who: string, cap: string, input: Record<string, unknown> = {}): Promise<unknown> => {
  const r = await fetch(`${d.url}/v1/${cap.replaceAll(".", "/")}`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${who}` }, body: JSON.stringify(input), signal: AbortSignal.timeout(20_000) });
  const b = (await r.json()) as { data?: unknown; error?: unknown };
  assert.ok(r.ok, `${cap}: ${JSON.stringify(b)}`);
  return b.data ?? b;
};

test("an agent speaks in a huddle without a question, and asks before it says words the others can not open", { timeout: 300_000 }, async () => {
  const el = elevenlabs();
  let source = "";
  const said: string[] = [];
  const model = scriptedModel(async function* (input, run) {
    const body = input.trigger?.body ?? "";
    if (/Read the private note/.test(body)) {
      yield* run("tool_search", { query: "chat_messages_list" });
      const note = yield* run("chat_messages_list", { threadId: source });
      said.push(/310k/.test(JSON.stringify(note.content)) ? "read" : "not read");
      return void (yield { type: "text", text: "Done." });
    }
    if (!/aloud/.test(body)) return;
    yield* run("tool_search", { query: "huddle say aloud" });
    const r = yield* run("huddles_say", { text: /private note/.test(body) ? "The limit is 310k." : "Morning. Three items today." });
    said.push(r.ok ? "ok" : JSON.stringify(r.content));
    yield { type: "text", text: "Done." };
  });
  const d = await boot(seededDir(), model, { vault: undefined, seams: { fetch: el.fetch } });
  const api = as(d);
  try {
    const mia = await join(d, "mia");
    await connect(d);
    const agentId = await makeAgent(d, "Dex", "You help the team.");
    const folder = dig(await api(d.token, "vault.folders.create", { idempotencyKey: "v-ai", name: "AI accounts", scope: "shared" }), "folder.id");
    const acct = await api(d.token, "providers.add", { idempotencyKey: "v-acct", providerKey: "anthropic", connection: "api_key", apiKey: `${API_KEY}A`, name: "Team AI", scope: "shared", folderId: folder });
    await api(d.token, "agents.update", { agentId, patch: { accountPolicy: "key", accountKey: dig(acct, "provider.handle") }, idempotencyKey: "v-upd" });
    await api(d.token, "talk.space.connect", { provider: "elevenlabs", fields: [{ key: "api_key", value: EL_KEY, secret: true }], idempotencyKey: "el-space" });

    // a channel Mia is not in, and two chats of the owner, Mia and the agent, with a huddle in each. In the second the agent read the channel before Mia came
    source = String(dig(await api(d.token, "channels.create", { name: "money", visibility: "invite", memberIds: [], agentIds: [agentId], idempotencyKey: "say-money" }), "channel.mainThreadId"));
    await api(d.token, "chat.post", { threadId: source, body: "The limit is 310k.", idempotencyKey: "say-note" });
    const start = async (name: string): Promise<string> => String(dig(await api(d.token, "chat.start", { kind: "chat", agentIds: [agentId], idempotencyKey: `say-${name}` }), "thread.threadId"));
    const miaJoins = async (threadId: string): Promise<void> => {
      await api(d.token, "threads.members.add", { threadId, personId: mia.personId, idempotencyKey: `say-mia-${threadId}` });
      await api(d.token, "huddles.start", { threadId, idempotencyKey: `say-huddle-${threadId}` });
    };
    const [chat, knows] = [await start("chat"), await start("knows")];

    const held = async (): Promise<number> => (dig(await api(d.token, "gate.holds.list", { states: ["held"] }), "holds") as unknown[]).length;
    const order = async (threadId: string, text: string): Promise<string> => {
      const [before, asked] = [said.length, await held()];
      await api(d.token, "chat.post", { threadId, body: text, mentions: [{ kind: "agent", id: agentId }], idempotencyKey: "say-" + String(before) });
      return waitFor(async () => (said.length > before ? said[before]! : (await held()) > asked ? "asked" : null), 60_000, () => hostLog(d));
    };
    assert.equal(await order(knows, "Read the private note"), "read", "the owner is alone in the chat");
    await miaJoins(chat);
    assert.equal(await order(chat, "Read the private note"), "not read", "with Mia there it does not open it");
    assert.equal(await order(chat, "Say hello aloud"), "ok", "no question for what everyone in the huddle can read");
    const heard = el.spoken.length;
    assert.ok(heard > 0, "it was spoken");
    await miaJoins(knows);
    assert.equal(await order(knows, "Say the private note aloud"), "asked", "Mia can not open where the words are from");
    assert.equal(el.spoken.length, heard, "nothing of it was spoken");
  } finally {
    await stop(d);
  }
});
