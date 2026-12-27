// Going on with a chat that came over from another tool: it becomes a chat of this product, with the person's own agent. One way for every screen that offers it.
import { NO_AGENT_LINE } from "../../../lib/agent-kind.ts";
import type { LiveMap } from "./provider/types.ts";

const rec = (x: unknown): Record<string, unknown> => (x && typeof x === "object" ? (x as Record<string, unknown>) : {});
const str = (x: unknown): string => (typeof x === "string" ? x : "");

export interface GoOnIn { conversationId: string; spaceId: string; agentId: string }

export const goOnMap: LiveMap = {
  cap: "sessions.continue",
  input: (i) => ({ conversationId: str(rec(i)["conversationId"]), destinationSpaceId: str(rec(i)["spaceId"]), destinationScope: "personal", agentId: str(rec(i)["agentId"]) }),
  out: (a) => ({ threadId: str(rec(a)["threadId"]) }),
};

/** The number of the chat it goes on in. Refuses with a sentence when the person has no agent. */
export async function goOn(conversationId: string, from: { space: Promise<unknown>; agent: Promise<unknown>; act: (i: GoOnIn) => Promise<unknown> }): Promise<string> {
  const [space, who] = await Promise.all([from.space, from.agent]);
  if (!who) throw Object.assign(new Error("no assistant"), { sentence: NO_AGENT_LINE });
  const threadId = str(rec(await from.act({ conversationId, spaceId: str(rec(space)["id"]), agentId: str(rec(who)["agentId"]) }))["threadId"]);
  if (!threadId) throw new Error("no chat came back");
  return threadId;
}
