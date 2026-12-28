// Who can answer a chat started in a folder, and who is in each chat that is already there.
// Plain Claude and ChatGPT are offered by model; a plain chat names no agent, only the company and the model.
import type { LiveMap } from "../provider/types.ts";

interface Agent { agentId: string; name: string; kind?: string; runtime?: string }
interface Account { ref: string; driver?: string; provider?: string; usable?: boolean }
interface Model { model: string; provider?: string; title?: string; allowed?: boolean }
interface Thread { threadId: string; title?: string; preview?: string; lastMessageAt?: number; createdAt?: number; agents?: { agentId: string }[]; members?: { kind: string; id: string }[] }

const PLAIN: Record<string, string> = { anthropic: "Claude", claude_code: "Claude", openai: "ChatGPT", codex: "ChatGPT" };

type Call = Parameters<NonNullable<LiveMap["out"]>>[3];
interface Plain { id: string; name: string; group: string }

/** Claude and ChatGPT by model, from the accounts this person may chat on. */
async function plainAnswers(call: NonNullable<Call>): Promise<Plain[]> {
  const who: Plain[] = [];
  try {
    const { accounts } = (await call("engine.accounts.list", { place: "chat" })) as { accounts: Account[] };
    for (const a of accounts) {
      const group = PLAIN[a.driver ?? ""] ?? PLAIN[a.provider ?? ""];
      if (!group || a.usable === false) continue;
      const { models } = (await call("engine.models.list", { accountRef: a.ref, probe: false })) as { models: Model[] };
      for (const m of models) {
        const id = `plain|${m.provider}|${m.model}`;
        if (!m.provider || m.allowed === false || who.some((w) => w.id === id)) continue;
        const title = m.title || m.model;
        who.push({ id, name: title.startsWith(group) ? title : `${group} \u00b7 ${title}`, group });
      }
    }
  } catch {
    return []; // no account list on this server: the agents alone
  }
  return who;
}

export const whoAnswers: LiveMap = {
  cap: "agents.list",
  input: () => ({}),
  // no Assistant here, and an agent that runs outside Vyre cannot be talked to from a folder
  out: async (raw, _input, _also, call) => {
    const agents = ((raw as { agents?: Agent[] }).agents ?? []).filter((a) => a.runtime !== "outside" && a.kind !== "assistant");
    const who = call ? await plainAnswers(call) : [];
    return [...who, ...agents.map((a) => ({ id: a.agentId, name: a.name, group: "Agents" }))];
  },
};

/** The chats of a folder, each with the names of who is in it and whether an agent is working there now. */
export const folderChats: LiveMap = {
  cap: "threads.list",
  input: (i) => ({ folderId: (i as { folderId: string }).folderId, order: "latest", kind: ["chat", "thread"] }),
  out: async (raw, _input, _also, call) => {
    const threads = (raw as { threads?: Thread[] }).threads ?? [];
    const ask = async (cap: string, input: object): Promise<unknown> => {
      try {
        return threads.length && call ? await call(cap, input) : null;
      } catch {
        return null; // a row without its names or its "Working" is still the chat
      }
    };
    const [agents, people, now] = await Promise.all([
      ask("agents.list", {}),
      ask("access.principals.list", { kind: "person", status: "active", limit: 500 }),
      ask("engine.now", {}),
    ]);
    const names = new Map<string, string>([
      ...((agents as { agents?: Agent[] } | null)?.agents ?? []).map((a) => [a.agentId, a.name] as const),
      ...((people as { principals?: { id: string; name: string }[] } | null)?.principals ?? []).map((p) => [p.id, p.name] as const),
    ]);
    const working = new Set(((now as { working?: { threadId?: string }[] } | null)?.working ?? []).map((w) => w.threadId));
    return {
      threads: threads.map((t) => {
        const ids = [...(t.agents ?? []).map((a) => a.agentId), ...(t.members ?? []).filter((m) => m.kind === "person").map((m) => m.id)];
        return {
          threadId: t.threadId,
          title: t.title ?? "",
          preview: t.preview ?? "",
          at: t.lastMessageAt ?? t.createdAt,
          with: [...new Set(ids)].map((id) => ({ id, name: names.get(id) ?? "" })),
          working: working.has(t.threadId),
        };
      }),
    };
  },
};

/** What `threads.start` is told: `to` is an agent's id, or one of the plain entries above. */
export function startInput(folderId: string, to: string, first: string, idempotencyKey: string): Record<string, unknown> {
  const [kind, provider, ...model] = to.split("|");
  const plain = kind === "plain";
  return { kind: "chat", agentIds: plain || !to ? [] : [to], ...(plain ? { provider, model: model.join("|") } : {}), folderId, first, idempotencyKey };
}
