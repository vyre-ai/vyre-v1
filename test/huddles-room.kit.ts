// A booted daemon with a chat, an agent and two members, for the live huddle tests. Stand-ins: the model and ElevenLabs.
import { API_KEY, boot, connect, hostLog, makeAgent, scriptedModel, seededDir, waitFor } from "./support/eco-live.ts";
import { join } from "./member-key-kit.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";

const EL_KEY = "el_space_FAKEsecretVALUE0123456789abcdef"; // secret-scan: fake

export interface Message {
  messageId: string;
  body?: string;
  author?: { kind: string };
}
/** The fields of an answer these tests read, whichever capability gave it. */
export interface Answer {
  status: number;
  data: {
    huddle?: { huddleId: string; parties: Array<{ who: string; state: string }> };
    link?: string;
    folder?: { id: string };
    provider?: { handle: string };
    thread?: { threadId: string };
    messages?: Message[];
    spoke?: boolean;
  };
}
export interface Frame {
  t?: string;
}

/** ElevenLabs as far as a huddle needs it: what was asked to be spoken, and a switch that makes it fail. */
export const voice = { spoken: [] as string[], broken: false };
const el = async (url: string, init?: { body?: unknown }) => {
  const none = async () => new ArrayBuffer(0);
  if (url.includes("single-use-token")) return { status: 200, text: async () => JSON.stringify({ token: "tok" }), arrayBuffer: none };
  if (voice.broken) return { status: 503, text: async () => "busy", arrayBuffer: none };
  voice.spoken.push((JSON.parse(String(init?.body)) as { text: string }).text);
  return { status: 200, text: async () => "", arrayBuffer: async () => new Uint8Array(16_000).buffer };
};

const as = (d: Daemon) => async (who: string, cap: string, input: object = {}): Promise<Answer> => {
  const r = await fetch(`${d.url}/v1/${cap.replaceAll(".", "/")}`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${who}` }, body: JSON.stringify(input) });
  const b = (await r.json()) as { data?: Answer["data"] };
  return { status: r.status, data: b.data ?? (b as Answer["data"]) };
};

export async function socket(d: Daemon, who: string) {
  const frames: Frame[] = [];
  const ws = new WebSocket(`${d.url.replace(/^http/, "ws")}/sync/v1/ws`, { headers: { authorization: `Bearer ${who}` } } as never);
  ws.addEventListener("message", (e) => {
    const s = String(e.data);
    if (s.startsWith("{")) frames.push(JSON.parse(s) as Frame);
  });
  await new Promise<void>((res, rej) => {
    ws.addEventListener("open", () => res());
    ws.addEventListener("error", () => rej(new Error("socket")));
  });
  return { frames, close: () => ws.close() };
}

export async function setup(script: Parameters<typeof scriptedModel>[0]) {
  voice.spoken.length = 0;
  voice.broken = false;
  const d = await boot(seededDir(), scriptedModel(script), { vault: undefined, seams: { fetch: el } });
  const api = as(d);
  const mia = await join(d, "mia"), noah = await join(d, "noah");
  await connect(d);
  const agent = await makeAgent(d, "Dex", "You help the team.");
  const folder = await api(d.token, "vault.folders.create", { idempotencyKey: "f", name: "AI accounts", scope: "shared" });
  const account = await api(d.token, "providers.add", { idempotencyKey: "a", providerKey: "anthropic", connection: "api_key", apiKey: `${API_KEY}A`, name: "Team AI", scope: "shared", folderId: folder.data.folder!.id });
  await api(d.token, "agents.update", { agentId: agent, patch: { accountPolicy: "key", accountKey: account.data.provider!.handle }, idempotencyKey: "u" });
  await api(d.token, "talk.space.connect", { provider: "elevenlabs", fields: [{ key: "api_key", value: EL_KEY, secret: true }], idempotencyKey: "el" });
  const chat = (await api(mia.token, "chat.start", { kind: "chat", agentIds: [agent], idempotencyKey: "c" })).data.thread!.threadId;
  const msgs = async () => {
    await d.hooks?.pump?.();
    return (await api(mia.token, "chat.messages.list", { threadId: chat })).data.messages ?? [];
  };
  const reply = (re: RegExp) => waitFor(async () => (await msgs()).find((m) => m.author?.kind === "agent" && re.test(m.body ?? "")) ?? null, 30_000, () => hostLog(d).slice(-1500));
  return { d, api, mia, noah, agent, chat, msgs, reply };
}
