// An agent made inside a private chat belongs to that chat. When its person leaves or is removed it goes to somebody who is still in the chat, and pauses when nobody is. The Space's owner and the admin
// who removes the person are not in the chat, so they get neither the agent nor its name.
import { VyreErr } from "../../../packages/contracts/src/errors.ts";
import { ifLive } from "../../../lib/host-call.ts";
import { leftByName } from "./named-agents.ts";
import type { PeopleDeps } from "./people.ts";

export interface FolderedAgent {
  agentId: string;
  folderId: string;
  /** the chat it was made in, when a chat made it */
  chatId?: string;
  madeFor?: string;
}

export const codeOf = (e: unknown): string => (e instanceof VyreErr ? e.error.code : "internal.unexpected");

/** Somebody who leaves can not come back to do it again, so what fails is tried once more at once. `strict` (a removal): no second try, the admin does it again. */
export async function twice<T>(run: () => Promise<T>, strict = false): Promise<T> {
  try {
    return await run();
  } catch (e) {
    if (strict) throw e;
    return await run();
  }
}

/** For each agent of a private chat: who can take it over, the first in line first (the chat module decides, by the rule it hands the chat itself on with). An agent that is not of a private chat is not in the answer. */
export async function leftInChats(
  d: Pick<PeopleDeps, "call" | "warn"> & { missed?: () => void },
  gone: string,
  agents: readonly FolderedAgent[],
  strict = false,
): Promise<Map<string, string[]>> {
  const threads = [...new Set(agents.flatMap((a) => (a.chatId ? [a.chatId] : [])))];
  if (threads.length === 0) return new Map();
  let left: Record<string, string[] | null> = {};
  try {
    left = (await twice(() => d.call("chat.next_in", { threads, gone }), strict)) as typeof left;
  } catch (e) {
    if (strict) throw e;
    // they count as private with nobody left, so the agents are not named and pause; `missed` lets the caller say that some were not looked up
    d.missed?.();
    d.warn?.("people: who is left in the chats of a person who goes is not known", { person: gone, code: codeOf(e) });
  }
  return new Map(agents.flatMap((a) => (a.chatId && left[a.chatId] !== null ? [[a.agentId, left[a.chatId] ?? []]] : [])));
}

/** The agents only some people know: those of a private chat, and those shared by name. Each with who can take it over. All others are the person's alone or the team's. */
export async function nextForClosed(
  d: Pick<PeopleDeps, "call" | "warn" | "access"> & { missed?: () => void },
  gone: string,
  agents: readonly FolderedAgent[],
  strict = false,
): Promise<Map<string, string[]>> {
  return new Map([...leftByName(d.access(), gone, agents), ...(await leftInChats(d, gone, agents, strict))]);
}

/** An agent and its folder get a new owner in the access records. This comes before the agents module writes the new owner: when Vyre stops in between, the agent is still found under the person who goes, and
 * the next try finishes it. Done already, it changes nothing. */
export async function moveAccess(
  d: Pick<PeopleDeps, "call">,
  a: { agentId: string; folderId: string },
  from: string,
  to: string,
  as?: Parameters<PeopleDeps["call"]>[2],
): Promise<void> {
  for (const resource of [
    { type: "folder", id: a.folderId },
    { type: "agent", id: a.agentId },
  ])
    await d.call("access.transfer_ownership", { resource, from, to }, as);
}

/** One agent on its way to its next owner. `strict` (a removal): a failure stops the removal. Otherwise it is tried twice: a move that was done already changes nothing. Answers whether the
 * agent moved. */
export async function handOn(
  d: Pick<PeopleDeps, "warn">,
  agentId: string,
  strict: boolean,
  move: () => Promise<unknown>,
): Promise<boolean> {
  try {
    await twice(move, strict);
    return true;
  } catch (e) {
    if (strict) throw e;
    // it stays, and pauses when its person is gone: nobody is kept from leaving over it
    d.warn?.("people: an agent could not be handed on", { agentId, code: codeOf(e) });
    return false;
  }
}

/** Hand each of those agents to the first in line. `strict` (a removal): a failure stops it, and doing it again hands on what is left. Otherwise (somebody leaves) one that can not move stays, and pauses when its person is gone. */
export async function handOnClosedAgents(
  d: Pick<PeopleDeps, "call" | "warn" | "access"> & { missed?: () => void },
  gone: string,
  strict = false,
): Promise<void> {
  const all = await ifLive<FolderedAgent[]>(d.call("agents.folders_of", { person: gone }), []);
  for (const [agentId, [to]] of await nextForClosed(d, gone, all, strict)) {
    if (to === undefined) continue;
    const { folderId } = all.find((a) => a.agentId === agentId)!;
    const keep = all.filter((a) => a.agentId !== agentId).map((a) => a.agentId);
    await handOn(d, agentId, strict, async () => {
      await moveAccess(d, { agentId, folderId }, gone, to);
      await d.call("agents.reassign_owned", { person: gone, kind: "agents", action: "reassign", to, keep });
    });
  }
}
