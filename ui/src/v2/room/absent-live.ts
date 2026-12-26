// What the line "Clara isn't in this chat" reads and does (absent.ts), mapped to what the product answers. A computer and a phone use the same.
import { askPost } from "../../../../lib/ask-agent.ts";
import type { LiveMap, LiveMaps } from "../provider/types.ts";
import { ownAssistant } from "./called.ts";

const obj = (x: unknown): Record<string, unknown> => (x && typeof x === "object" ? (x as Record<string, unknown>) : {});
const str = (x: unknown): string => (typeof x === "string" ? x : "");
const key = (): string => globalThis.crypto.randomUUID();
const ok = (): { ok: true } => ({ ok: true });

/** Which agents are in a chat, your own Assistant counted in; in a channel, which one. */
const here: LiveMap = {
  cap: "threads.get",
  input: (i) => ({ threadId: str(obj(i)["thread"]) }),
  out: (raw, _i, _also, _call, client) => {
    const t = obj(obj(raw)["thread"]);
    const own = ownAssistant(client);
    const agents = (t["agents"] as { agentId: string }[]).map((a) => a.agentId);
    return { agents: [...agents, ...(own ? [own] : [])], ...(str(t["channelId"]) ? { channel: str(t["channelId"]) } : {}) };
  },
};

/** The project a channel belongs to, and whether this person may change who is on it; null for a channel of its own. */
const channelProject: LiveMap = {
  cap: "projects.for_channel",
  input: (i) => ({ channelId: str(obj(i)["channel"]) }),
  out: async (raw, _i, _also, _call, client) => {
    const id = str(obj(raw)["projectId"]);
    if (!id) return null;
    const reach = client ? obj(await client.call("access.reach", { items: [{ type: "project", id }] }))["items"] : [];
    return { id, mayAdd: (reach as { level?: string }[])[0]?.level === "manage" };
  },
};

export const absentMaps = {
  get: {
    "room.here": here,
    "room.channel_project": channelProject,
    // a channel's agents are added by those who manage it
    "room.may_add": { cap: "channels.get", input: (i) => ({ channelId: str(obj(i)["channel"]) }), out: (raw) => obj(obj(raw)["channel"])["mayManage"] === true },
  },
  act: {
    "room.agent.add": { cap: "threads.add_agent", input: (i) => ({ threadId: str(obj(i)["thread"]), agentId: str(obj(i)["agent"]), mode: "listen" }), out: ok },
    "room.channel.agent.add": { cap: "channels.agents.add", input: (i) => ({ channelId: str(obj(i)["channel"]), agentId: str(obj(i)["agent"]) }), out: ok },
    "room.project.agent.add": { cap: "projects.members.set", input: (i) => ({ projectId: str(obj(i)["project"]), principal: str(obj(i)["agent"]), role: "member", idempotencyKey: key() }), out: ok },
    "room.ask": { cap: "chat.post", input: (i) => askPost(str(obj(i)["thread"]), str(obj(i)["message"]), { id: str(obj(i)["agent"]), name: str(obj(i)["name"]) }, str(obj(i)["me"]), key()), out: ok },
  },
} satisfies LiveMaps;
