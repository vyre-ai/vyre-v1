// In the chat of an agent still named by its own description, one press takes a short name (lead, 27 Dec). Nothing is renamed until it is pressed.
import { looksLikeDescription, suggestName } from "../../../lib/words/agent-name.ts";

export interface ShortName {
  id: string;
  to: string;
}

export interface Known {
  id: string;
  name: string;
  agent: boolean;
  closed?: boolean;
}

export interface ShortReads {
  /** agents.get of one agent */
  agent(id: string): Promise<unknown>;
  /** this person's role in the Space */
  role(): Promise<unknown>;
}

/** The first agent of this chat whose name is its description cut off and whom this person may rename: its owner, or an owner or admin of the Space. */
export async function readShorter(reads: ShortReads, everyone: readonly Known[], inChat: readonly string[], me: string): Promise<ShortName | null> {
  for (const p of everyone) {
    // nothing is read for a name no description could have made
    if (!p.agent || p.closed || !inChat.includes(p.id) || !looksLikeDescription(p.name, p.name)) continue;
    const a = (await reads.agent(p.id).catch(() => null)) as { name?: string; role?: string; kind?: string; ownerId?: string } | null;
    if (!a?.name || a.kind === "assistant" || !looksLikeDescription(a.name, a.role ?? "")) continue;
    if (a.ownerId !== me && !/^(owner|admin)$/i.test(String((await reads.role().catch(() => "")) ?? ""))) continue;
    const to = suggestName(`${a.name} ${a.role ?? ""}`, everyone.map((x) => x.name));
    if (to) return { id: p.id, to };
  }
  return null;
}
