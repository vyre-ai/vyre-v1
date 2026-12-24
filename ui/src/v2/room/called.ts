// Who a message typed on the new screens calls: the names after @, matched against the people and agents this session knows. Every send that carries typed words asks here.
import { mentionsIn } from "../../../../lib/ask-agent.ts";
import type { Named } from "../../../../lib/ask-agent.ts";
import type { LiveClient } from "../provider/types.ts";

/** What chat.post takes at most. */
const MOST = 50;

type Principal = { id: string; name: string; kind?: string; private?: boolean; hidden?: boolean; assistant?: boolean };

/** Your own Assistant's id: the session marks it, whatever you named it. It answers you where it was not added. */
export function ownAssistant(client: LiveClient | undefined): string | undefined {
  const all = client?.session?.read("principals");
  const me = client?.session?.read("me") as { name?: string } | null | undefined;
  const own = `${(me?.name ?? "").trim().split(/\s+/)[0]}’s Assistant`.toLowerCase();
  if (!Array.isArray(all)) return undefined;
  const agents = (all as Principal[]).filter((p) => p.kind === "agent" && !p.private && !p.hidden);
  return (agents.find((p) => p.assistant) ?? agents.find((p) => p.name.replaceAll("'", "’").toLowerCase() === own))?.id;
}

/** `mentions` for chat.post, or nothing when the words name nobody. Somebody else's own agent (private) and a hidden one are never called: the server would refuse the whole message. */
export function called(text: string, client: LiveClient | undefined): { mentions?: ReturnType<typeof mentionsIn> } {
  if (!text.includes("@") || !client?.session) return {};
  const all = client.session.read("principals");
  if (!Array.isArray(all)) return {};
  const me = client.session.read("me") as { id?: string; name?: string } | null;
  // They are matched all the same and dropped after: "@Ben's Assistant" is that agent, which calls nobody, and not Ben
  const closed = new Set((all as Principal[]).filter((p) => p.private || p.hidden).map((p) => p.id));
  const known: Named[] = (all as Principal[]).filter((p) => p.id !== me?.id).map((p) => ({ id: p.id, name: p.name, kind: p.kind === "agent" ? "agent" : "person" }));
  // your own Assistant is "Assistant" to you, unless another agent really has that name
  const own = `${(me?.name ?? "").trim().split(/\s+/)[0]}’s Assistant`;
  const mine = known.find((p) => p.kind === "agent" && p.name.replaceAll("'", "’").toLowerCase() === own.toLowerCase());
  if (mine && !known.some((p) => p.name.toLowerCase() === "assistant")) known.push({ ...mine, name: "Assistant" });
  const mentions = mentionsIn(text, known).filter((m) => !closed.has(m.id)).slice(0, MOST);
  return mentions.length ? { mentions } : {};
}
